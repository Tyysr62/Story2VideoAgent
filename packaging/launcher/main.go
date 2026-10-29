package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

type options struct {
	home                                               string
	configure, stop, status, demo, headless, noBrowser bool
}

func main() {
	var o options
	flag.StringVar(&o.home, "home", "", "用户配置和数据目录")
	flag.BoolVar(&o.configure, "configure", false, "打开本地配置")
	flag.BoolVar(&o.stop, "stop", false, "安全停止本地服务")
	flag.BoolVar(&o.status, "status", false, "检查本地服务状态")
	flag.BoolVar(&o.demo, "demo", false, "独立的离线联调素材")
	flag.BoolVar(&o.headless, "headless", false, "不显示提示框")
	flag.BoolVar(&o.noBrowser, "no-browser", false, "不自动打开浏览器")
	flag.Parse()
	executable, err := os.Executable()
	if err == nil && o.home == "" {
		var base string
		base, err = os.UserCacheDir()
		o.home = filepath.Join(base, "Story2VideoAgent")
	}
	if err == nil {
		o.home, err = filepath.Abs(o.home)
	}
	if err == nil {
		err = run(filepath.Dir(executable), o)
	}
	if err != nil {
		if o.headless {
			_, _ = fmt.Fprintln(os.Stderr, err)
		} else {
			notify(err.Error())
		}
		os.Exit(1)
	}
}

func run(appRoot string, o options) error {
	if o.stop || o.status {
		state, err := readReady(o.home)
		if err != nil {
			return fmt.Errorf("服务未启动，或运行状态文件不可用")
		}
		if o.stop {
			return stopServer(state)
		}
		busy, err := queryStatus(state)
		if err != nil {
			return err
		}
		return json.NewEncoder(os.Stdout).Encode(map[string]any{"url": state.URL, "pid": state.PID, "busy": busy})
	}
	created, err := prepareProfile(appRoot, o.home)
	if err != nil {
		return fmt.Errorf("无法准备本地配置和目录：%w", err)
	}
	if o.configure || created && !o.demo && !o.headless {
		config := filepath.Join(o.home, ".env.local")
		cmd := exec.Command(filepath.Join(os.Getenv("WINDIR"), "System32", "notepad.exe"), config)
		if err := cmd.Start(); err != nil {
			return fmt.Errorf("请手动编辑配置文件：%s", config)
		}
		if created {
			notify("已创建本地配置文件。\n请填写 DeepSeek、OpenRouter 与对象存储配置，保存后再次启动。\n后续可从开始菜单打开配置；修改配置后先停止服务再启动。")
		}
		return nil
	}
	markerClose, _, err := acquireMutex(appMutex)
	if err != nil {
		return err
	}
	defer markerClose()
	identity, err := profileIdentity(o.home)
	if err != nil {
		return err
	}
	digest := sha256.Sum256([]byte(identity))
	closeLock, existing, err := acquireMutex(appMutex + "." + hex.EncodeToString(digest[:8]))
	if err != nil {
		return err
	}
	defer closeLock()
	if existing {
		for deadline := time.Now().Add(90 * time.Second); time.Now().Before(deadline); time.Sleep(300 * time.Millisecond) {
			if state, err := readReady(o.home); err == nil {
				if _, err := queryStatus(state); err == nil {
					if err := ensureMode(state, o.demo); err != nil {
						return err
					}
					if !o.noBrowser {
						return openItem(state.URL)
					}
					return nil
				}
			}
		}
		return fmt.Errorf("程序已经在启动或运行，请检查用户目录中的 logs/server.log；没有启动第二实例")
	}
	if state, err := readReady(o.home); err == nil {
		if _, err := queryStatus(state); err == nil {
			if err := ensureMode(state, o.demo); err != nil {
				return err
			}
			if !o.noBrowser {
				return openItem(state.URL)
			}
			return nil
		}
		if processAlive(state.PID) {
			return fmt.Errorf("旧后台仍在运行但暂时无响应，请稍后或检查日志；没有启动第二实例")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	_ = os.Remove(filepath.Join(o.home, "runtime.json"))
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return err
	}
	token := hex.EncodeToString(secret)
	node := filepath.Join(appRoot, "runtime", "node.exe")
	entry := filepath.Join(appRoot, "app", "src", "server", "main.js")
	args := []string{entry}
	if o.demo {
		args = append(args, "--demo")
	}
	cmd := exec.Command(node, args...)
	cmd.Dir = filepath.Join(appRoot, "app")
	configureChild(cmd)
	cmd.Env = overrideEnv(os.Environ(), map[string]string{
		"STORY_AGENT_ENV_FILE": filepath.Join(o.home, ".env.local"), "STORY_AGENT_USER_HOME": o.home,
		"STORY_AGENT_STATIC_DIR": filepath.Join(appRoot, "app", "dist"), "STORY_AGENT_READY_FILE": filepath.Join(o.home, "runtime.json"),
		"STORY_AGENT_DESKTOP_TOKEN": token,
	})
	log, err := os.OpenFile(filepath.Join(o.home, "logs", "server.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
	if err != nil {
		return err
	}
	defer log.Close()
	cmd.Stdout, cmd.Stderr = log, log
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("内置运行时无法启动，请重新安装并查看日志")
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	opened := false
	for deadline := time.Now().Add(90 * time.Second); time.Now().Before(deadline); time.Sleep(250 * time.Millisecond) {
		select {
		case err := <-done:
			if err == nil {
				return nil
			}
			return fmt.Errorf("后台启动失败，请检查 logs/server.log")
		default:
		}
		state, err := readReady(o.home)
		if err == nil && state.Token == token && state.PID == cmd.Process.Pid {
			if _, err := queryStatus(state); err == nil {
				if !o.noBrowser {
					if err := openItem(state.URL); err != nil && !o.headless {
						notify(err.Error() + "，可手动打开：" + state.URL)
					}
				}
				opened = true
				break
			}
		}
	}
	if !opened && !o.headless {
		notify("后台仍在启动，请检查 logs/server.log。不会强制终止已有任务。")
	}
	return <-done
}
