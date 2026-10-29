package main

import (
	"fmt"
	"os"
	"testing"
)

func TestNamedMutexDistinguishesDuplicateLauncher(t *testing.T) {
	name := fmt.Sprintf("Local\\Story2VideoAgent.Test.%d", os.Getpid())
	closeFirst, exists, err := acquireMutex(name)
	if err != nil || exists {
		t.Fatalf("first: exists=%v error=%v", exists, err)
	}
	defer closeFirst()
	closeSecond, exists, err := acquireMutex(name)
	if err != nil || !exists {
		t.Fatalf("duplicate: exists=%v error=%v", exists, err)
	}
	defer closeSecond()
}

func TestProcessLivenessDoesNotKillOrAdoptProcesses(t *testing.T) {
	if !processAlive(os.Getpid()) {
		t.Fatal("own process considered stopped")
	}
	if processAlive(999999999) {
		t.Fatal("nonexistent process considered active")
	}
}
