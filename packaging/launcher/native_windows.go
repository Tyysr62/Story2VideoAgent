package main

import (
	"fmt"
	"os/exec"
	"syscall"
	"unsafe"
)

var kernel32 = syscall.NewLazyDLL("kernel32.dll")
var createMutex = kernel32.NewProc("CreateMutexW")
var shellExecute = syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")
var messageBox = syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")

func acquireMutex(name string) (func(), bool, error) {
	text, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		return nil, false, err
	}
	handle, _, last := createMutex.Call(0, 0, uintptr(unsafe.Pointer(text)))
	if handle == 0 {
		return nil, false, fmt.Errorf("无法创建程序互斥锁")
	}
	return func() { _ = syscall.CloseHandle(syscall.Handle(handle)) }, last == syscall.Errno(183), nil
}
func openItem(target string) error {
	verb, _ := syscall.UTF16PtrFromString("open")
	path, err := syscall.UTF16PtrFromString(target)
	if err != nil {
		return err
	}
	result, _, _ := shellExecute.Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(path)), 0, 0, 1)
	if result <= 32 {
		return fmt.Errorf("无法打开浏览器或文件夹")
	}
	return nil
}
func notify(text string) {
	body, _ := syscall.UTF16PtrFromString(text)
	title, _ := syscall.UTF16PtrFromString("Story2VideoAgent")
	_, _, _ = messageBox.Call(0, uintptr(unsafe.Pointer(body)), uintptr(unsafe.Pointer(title)), 0x40)
}
func configureChild(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
}
func processAlive(pid int) bool {
	handle, err := syscall.OpenProcess(0x1000, false, uint32(pid))
	if err != nil {
		return err != syscall.Errno(87) // ERROR_INVALID_PARAMETER: no such process.
	}
	defer syscall.CloseHandle(handle)
	var code uint32
	return syscall.GetExitCodeProcess(handle, &code) != nil || code == 259
}
