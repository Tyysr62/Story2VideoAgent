package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const appMutex = `Local\Story2VideoAgent.Desktop`

type readyState struct {
	URL   string `json:"url"`
	PID   int    `json:"pid"`
	Token string `json:"token"`
	Mode  string `json:"mode"`
}

func prepareProfile(appRoot, home string) (bool, error) {
	for _, dir := range []string{home, filepath.Join(home, "data"), filepath.Join(home, "logs")} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			return false, err
		}
	}
	config := filepath.Join(home, ".env.local")
	file, err := os.OpenFile(config, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if errors.Is(err, os.ErrExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	template, err := os.ReadFile(filepath.Join(appRoot, "config.example.env"))
	if err == nil {
		_, err = file.Write(template)
	}
	closeErr := file.Close()
	if err != nil {
		_ = os.Remove(config)
		return false, err
	}
	if closeErr != nil {
		return false, closeErr
	}
	return true, nil
}

func validReady(state readyState) bool {
	parsed, err := url.Parse(state.URL)
	if err != nil {
		return false
	}
	port, err := strconv.Atoi(parsed.Port())
	return err == nil && port > 0 && port <= 65535 && parsed.Scheme == "http" && parsed.Hostname() == "127.0.0.1" && parsed.User == nil && parsed.Path == "" && parsed.RawQuery == "" && parsed.Fragment == "" && state.PID > 0 && len(state.Token) >= 32 && (state.Mode == "live" || state.Mode == "demo")
}

func ensureMode(state readyState, demo bool) error {
	expected := "live"
	if demo {
		expected = "demo"
	}
	if state.Mode != expected {
		return fmt.Errorf("已有程序与本次启动的真实/演示模式不同，请先停止服务再切换；没有复用其他模式")
	}
	return nil
}
func profileIdentity(home string) (string, error) {
	real, err := filepath.EvalSymlinks(home)
	if err != nil {
		return "", err
	}
	return strings.ToLower(filepath.Clean(real)), nil
}

func readReady(home string) (readyState, error) {
	var state readyState
	raw, err := os.ReadFile(filepath.Join(home, "runtime.json"))
	if err != nil {
		return state, err
	}
	if len(raw) > 4096 || json.Unmarshal(raw, &state) != nil || !validReady(state) {
		return state, fmt.Errorf("本地运行状态无效，请检查日志；未启动第二实例")
	}
	return state, nil
}

var localClient = &http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{Proxy: nil}, CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}

func controlRequest(state readyState, path, method string) ([]byte, int, error) {
	if !validReady(state) {
		return nil, 0, fmt.Errorf("本地服务地址无效")
	}
	request, err := http.NewRequest(method, state.URL+path, bytes.NewReader(nil))
	if err != nil {
		return nil, 0, err
	}
	request.Header.Set("Authorization", "Bearer "+state.Token)
	response, err := localClient.Do(request)
	if err != nil {
		return nil, 0, fmt.Errorf("暂时无法连接本地服务")
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, 8192))
	return body, response.StatusCode, err
}
func queryStatus(state readyState) (bool, error) {
	body, code, err := controlRequest(state, "/api/desktop/status", http.MethodGet)
	if err != nil {
		return false, err
	}
	var result struct {
		Status string `json:"status"`
		Busy   bool   `json:"busy"`
		Mode   string `json:"mode"`
	}
	if code != 200 || json.Unmarshal(body, &result) != nil || result.Status != "ok" || result.Mode != state.Mode {
		return false, fmt.Errorf("本地服务身份或状态校验失败")
	}
	return result.Busy, nil
}
func stopServer(state readyState) error {
	_, code, err := controlRequest(state, "/api/desktop/stop", http.MethodPost)
	if err != nil {
		return err
	}
	if code == 409 {
		return fmt.Errorf("仍有规划或生成任务，请完成后再停止服务。没有强制结束任务。")
	}
	if code != 200 {
		return fmt.Errorf("无法停止本地服务，请查看日志")
	}
	return nil
}
func overrideEnv(original []string, values map[string]string) []string {
	result := make([]string, 0, len(original)+len(values))
	for _, item := range original {
		key := strings.SplitN(item, "=", 2)[0]
		keep := true
		for name := range values {
			if strings.EqualFold(key, name) {
				keep = false
				break
			}
		}
		if keep {
			result = append(result, item)
		}
	}
	for key, value := range values {
		result = append(result, key+"="+value)
	}
	return result
}
