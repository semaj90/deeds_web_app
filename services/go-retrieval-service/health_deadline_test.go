package main

import (
	"context"
	"net"
	"net/http"
	"testing"
	"time"

	pb "github.com/deeds-web-app/services/go-retrieval-service/proto/retrieval"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

func TestHealthReturnsWhenRedisDoesNotRespond(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	connections := make(chan net.Conn, 1)
	go func() {
		conn, err := listener.Accept()
		if err == nil {
			connections <- conn
		}
	}()
	defer func() {
		select {
		case conn := <-connections:
			conn.Close()
		default:
		}
	}()
	client := redis.NewClient(&redis.Options{Addr: listener.Addr().String(), ContextTimeoutEnabled: true, MaxRetries: -1})
	defer client.Close()
	pool, err := pgxpool.New(context.Background(), "postgres://test:test@127.0.0.1:1/test?connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	server := &retrievalServer{pool: pool, rdb: client, httpClient: &http.Client{}, cfg: config{EmbeddingBaseURL: "http://127.0.0.1:1"}}
	start := time.Now()
	response, err := server.Health(context.Background(), &pb.HealthRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if time.Since(start) > 4*time.Second {
		t.Fatal("health check exceeded its bounded deadline")
	}
	if response.RedisConnected || response.Status == "healthy" {
		t.Fatalf("unresponsive Redis was reported healthy: %+v", response)
	}
}
