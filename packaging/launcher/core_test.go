package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestProfileNeverOverwritesExistingConfiguration(t *testing.T) {
	app := t.TempDir()
	home := filepath.Join(t.TempDir(), "用户配置")
	if err := os.WriteFile(filepath.Join(app, "config.example.env"), []byte("DEEPSEEK_API_KEY=\nPORT=0\n"), 0600); err != nil {
		t.Fatal(err)
	}
	created, err := prepareProfile(app, home)
	if err != nil || !created {
		t.Fatalf("created=%v error=%v", created, err)
	}
	config := filepath.Join(home, ".env.local")
	original := []byte("DEEPSEEK_API_KEY=fixture-do-not-overwrite\n")
	if err := os.WriteFile(config, original, 0600); err != nil {
		t.Fatal(err)
	}
	created, err = prepareProfile(app, home)
	if err != nil || created {
		t.Fatalf("created=%v error=%v", created, err)
	}
	actual, _ := os.ReadFile(config)
	if string(actual) != string(original) {
		t.Fatal("configuration overwritten")
	}
	for _, dir := range []string{"data", "logs"} {
		if info, err := os.Stat(filepath.Join(home, dir)); err != nil || !info.IsDir() {
			t.Fatalf("missing %s", dir)
		}
	}
}

func TestModeCannotSilentlyReuseTheOtherService(t *testing.T) {
	if ensureMode(readyState{Mode: "demo"}, false) == nil {
		t.Fatal("normal launch adopted a demo")
	}
	if ensureMode(readyState{Mode: "live"}, true) == nil {
		t.Fatal("demo adopted a live service")
	}
	if err := ensureMode(readyState{Mode: "demo"}, true); err != nil {
		t.Fatal(err)
	}
}

func TestWindowsProfileIdentityIgnoresPathCase(t *testing.T) {
	home := t.TempDir()
	first, err := profileIdentity(home)
	if err != nil {
		t.Fatal(err)
	}
	other, err := profileIdentity(strings.ToUpper(home))
	if err != nil {
		t.Fatal(err)
	}
	if first != other {
		t.Fatal("same Windows directory has different identities")
	}
}

func TestReadyRejectsNonLocalOrMalformedAddresses(t *testing.T) {
	for _, url := range []string{"https://example.com", "http://localhost:1234", "http://127.0.0.1:1234/path", "file:///etc/passwd", "http://user:pass@127.0.0.1:1234", "http://127.0.0.1:0"} {
		if validReady(readyState{URL: url, PID: 1, Token: "a-long-local-fixture-token-123456789", Mode: "live"}) {
			t.Fatalf("accepted %s", url)
		}
	}
	if !validReady(readyState{URL: "http://127.0.0.1:1234", PID: 123, Token: "a-long-local-fixture-token-123456789", Mode: "live"}) {
		t.Fatal("rejected valid readiness")
	}
}

func TestLocalControlUsesTokenAndRejectsBusyStop(t *testing.T) {
	token := "fixture-token-1234567890123456789012345"
	stops := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+token {
			t.Error("missing local authentication")
			w.WriteHeader(403)
			return
		}
		if r.URL.Path == "/api/desktop/stop" {
			stops++
			w.WriteHeader(409)
			_, _ = w.Write([]byte(`{"error":"busy"}`))
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok", "busy": true, "mode": "live"})
	}))
	defer server.Close()
	state := readyState{URL: server.URL, PID: 42, Token: token, Mode: "live"}
	busy, err := queryStatus(state)
	if err != nil || !busy {
		t.Fatalf("busy=%v err=%v", busy, err)
	}
	if err := stopServer(state); err == nil {
		t.Fatal("busy stop accepted")
	}
	if stops != 1 {
		t.Fatal("unexpected stop count")
	}
}

func TestReadyFileCarriesNoConfigurationAndValidatesOnRead(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, "runtime.json")
	if err := os.WriteFile(path, []byte(`{"url":"http://example.com:80","pid":123,"token":"fixture-token-12345678901234567890"}`), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := readReady(home); err == nil {
		t.Fatal("untrusted endpoint accepted")
	}
}
