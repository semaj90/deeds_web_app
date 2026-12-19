package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/peer"
	"google.golang.org/grpc/status"
)

type grpcUnixEndpointLease struct {
	Endpoint  string    `json:"endpoint"`
	WorkerID  string    `json:"worker_id"`
	Epoch     uint64    `json:"epoch"`
	ExpiresAt time.Time `json:"expires_at"`
}

type grpcUnixEndpointConfig struct {
	SocketPath, LeasePath, WorkerID string
	Epoch                           uint64
}

func (c grpcUnixEndpointConfig) check(ctx context.Context) error {
	p, ok := peer.FromContext(ctx)
	if !ok || p.Addr == nil {
		return status.Error(codes.PermissionDenied, "GRPC_PEER_IDENTITY_MISSING")
	}
	if p.Addr.Network() != "unix" {
		return nil
	}
	if err := verifyGRPCUnixEndpointLease(c.LeasePath, c.SocketPath, c.WorkerID, c.Epoch, time.Now().UTC()); err != nil {
		return status.Error(codes.PermissionDenied, "GRPC_UDS_LEASE_INVALID")
	}
	return nil
}

func (c grpcUnixEndpointConfig) unary(ctx context.Context, req any, _ *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (any, error) {
	if err := c.check(ctx); err != nil {
		return nil, err
	}
	return handler(ctx, req)
}

func (c grpcUnixEndpointConfig) stream(srv any, stream grpc.ServerStream, _ *grpc.StreamServerInfo, handler grpc.StreamHandler) error {
	if err := c.check(stream.Context()); err != nil {
		return err
	}
	return handler(srv, &leaseCheckedServerStream{ServerStream: stream, endpoint: c})
}

type leaseCheckedServerStream struct {
	grpc.ServerStream
	endpoint grpcUnixEndpointConfig
}

func (s *leaseCheckedServerStream) SendMsg(message any) error {
	if err := s.endpoint.check(s.Context()); err != nil {
		return err
	}
	return s.ServerStream.SendMsg(message)
}

func (s *leaseCheckedServerStream) RecvMsg(message any) error {
	if err := s.endpoint.check(s.Context()); err != nil {
		return err
	}
	return s.ServerStream.RecvMsg(message)
}

// Lease is provisioned by the operator. Never acquire or renew it here.
func verifyGRPCUnixEndpointLease(path, socketPath, workerID string, epoch uint64, now time.Time) error {
	if !filepath.IsAbs(path) || workerID == "" || epoch == 0 {
		return fmt.Errorf("GRPC_UDS_LEASE_REQUIRED")
	}
	f, err := os.Open(path)
	if err != nil {
		return fmt.Errorf("GRPC_UDS_LEASE_UNREADABLE")
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 4097))
	if err != nil || len(data) > 4096 {
		return fmt.Errorf("GRPC_UDS_LEASE_UNREADABLE")
	}
	var lease grpcUnixEndpointLease
	if json.Unmarshal(data, &lease) != nil || lease.Endpoint != socketPath || lease.WorkerID != workerID ||
		lease.Epoch != epoch || !now.Before(lease.ExpiresAt) {
		return fmt.Errorf("GRPC_UDS_LEASE_INVALID")
	}
	return nil
}

// listenQualifiedUnixGRPC creates an optional local listener. It never
// removes an existing path. The same gRPC authentication interceptors apply.
func listenQualifiedUnixGRPC(socketPath string) (net.Listener, error) {
	if runtime.GOOS == "windows" {
		return nil, fmt.Errorf("GRPC_UDS_REQUIRES_UNIX_HOST")
	}
	if !filepath.IsAbs(socketPath) {
		return nil, fmt.Errorf("GRPC_UDS_PATH must be absolute")
	}
	if _, err := os.Lstat(socketPath); !os.IsNotExist(err) {
		return nil, fmt.Errorf("GRPC_UDS_PATH must be a new socket path")
	}
	listener, err := net.Listen("unix", socketPath)
	if err != nil {
		return nil, err
	}
	if err := os.Chmod(socketPath, 0600); err != nil {
		_ = listener.Close()
		return nil, fmt.Errorf("secure unix socket: %w", err)
	}
	return listener, nil
}
