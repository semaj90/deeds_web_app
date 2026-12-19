package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/health"
	healthpb "google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

func TestGRPCUnixEndpointLease(t *testing.T) {
	now := time.Now().UTC()
	path := filepath.Join(t.TempDir(), "lease.json")
	socket := filepath.Join(t.TempDir(), "grpc.sock")
	lease := grpcUnixEndpointLease{Endpoint: socket, WorkerID: "worker:1", Epoch: 7, ExpiresAt: now.Add(time.Minute)}
	data, err := json.Marshal(lease)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	if err := verifyGRPCUnixEndpointLease(path, socket, "worker:1", 7, now); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		socket, worker string
		epoch          uint64
		at             time.Time
	}{
		{socket, "worker:1", 8, now}, {socket, "other", 7, now},
		{socket + "x", "worker:1", 7, now}, {socket, "worker:1", 7, now.Add(time.Minute)},
	} {
		if verifyGRPCUnixEndpointLease(path, tc.socket, tc.worker, tc.epoch, tc.at) == nil {
			t.Fatal("invalid lease accepted")
		}
	}
}

func TestUnixGRPCLocalAuthenticationAndLeaseRevocation(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix host required for socket integration")
	}
	dir := t.TempDir()
	socket, leasePath := filepath.Join(dir, "g.sock"), filepath.Join(dir, "lease.json")
	lease := grpcUnixEndpointLease{Endpoint: socket, WorkerID: "worker:1", Epoch: 7, ExpiresAt: time.Now().Add(time.Minute)}
	writeLease := func() {
		data, err := json.Marshal(lease)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(leasePath, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	writeLease()
	listener, err := listenQualifiedUnixGRPC(socket)
	if err != nil {
		t.Fatal(err)
	}
	endpoint := grpcUnixEndpointConfig{SocketPath: socket, LeasePath: leasePath, WorkerID: "worker:1", Epoch: 7}
	server := grpc.NewServer(grpc.ChainUnaryInterceptor(serviceGRPCUnaryAuthInterceptor("fixture-secret"), endpoint.unary))
	healthpb.RegisterHealthServer(server, health.NewServer())
	go func() { _ = server.Serve(listener) }()
	defer server.Stop()
	conn, err := grpc.NewClient("unix://"+socket, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	client := healthpb.NewHealthClient(conn)
	if _, err := client.Check(ctx, &healthpb.HealthCheckRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("missing authentication: %v", err)
	}
	auth := metadata.AppendToOutgoingContext(ctx, "authorization", "Bearer fixture-secret")
	if _, err := client.Check(auth, &healthpb.HealthCheckRequest{}); err != nil {
		t.Fatal(err)
	}
	lease.Epoch++
	writeLease()
	if _, err := client.Check(auth, &healthpb.HealthCheckRequest{}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("revoked lease accepted: %v", err)
	}
}

func TestUnixListenerNeverReplacesExistingPath(t *testing.T) {
	path := filepath.Join(t.TempDir(), "existing")
	if err := os.WriteFile(path, []byte("preserve"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := listenQualifiedUnixGRPC(path); err == nil {
		t.Fatal("existing path accepted")
	}
	data, _ := os.ReadFile(path)
	if string(data) != "preserve" {
		t.Fatal("existing path modified")
	}
	if runtime.GOOS == "windows" {
		t.Skip("Unix host required for listener smoke")
	}
	listener, err := listenQualifiedUnixGRPC(filepath.Join(t.TempDir(), "grpc.sock"))
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
}
