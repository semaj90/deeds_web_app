package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

func TestServiceHTTPAuthProtectsDataRoutesAndLeavesHealthPublic(t *testing.T) {
	called := 0
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		called++
		w.WriteHeader(http.StatusNoContent)
	})
	handler := serviceHTTPAuthMiddleware("service-secret-fixture", next)

	for _, tc := range []struct {
		name, method, path, bearer string
		wantStatus                 int
	}{
		{name: "public health", method: http.MethodGet, path: "/health", wantStatus: http.StatusNoContent},
		{name: "missing token", method: http.MethodPost, path: "/search/codebase", wantStatus: http.StatusUnauthorized},
		{name: "wrong token", method: http.MethodPost, path: "/search/codebase", bearer: "Bearer wrong", wantStatus: http.StatusUnauthorized},
		{name: "valid token", method: http.MethodPost, path: "/search/codebase", bearer: "Bearer service-secret-fixture", wantStatus: http.StatusNoContent},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, tc.path, nil)
			if tc.bearer != "" {
				req.Header.Set(serviceAuthorizationHeader, tc.bearer)
			}
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, req)
			if res.Code != tc.wantStatus {
				t.Fatalf("status=%d want=%d body=%s", res.Code, tc.wantStatus, res.Body.String())
			}
		})
	}
	if called != 2 {
		t.Fatalf("next handler called %d times, want health and valid-token requests only", called)
	}
}

func TestServiceHTTPAuthFailsClosedWhenTokenIsUnconfigured(t *testing.T) {
	handler := serviceHTTPAuthMiddleware("", http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("protected handler must not run without configured service token")
	}))
	req := httptest.NewRequest(http.MethodGet, "/stats", nil)
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, req)
	if res.Code != http.StatusServiceUnavailable || !containsAuthCode(res.Body.String(), "SERVICE_AUTH_NOT_CONFIGURED") {
		t.Fatalf("status/body = %d %s", res.Code, res.Body.String())
	}
}

func TestServiceGRPCUnaryAuth(t *testing.T) {
	interceptor := serviceGRPCUnaryAuthInterceptor("service-secret-fixture")
	called := false
	handler := func(context.Context, any) (any, error) {
		called = true
		return "ok", nil
	}

	if _, err := interceptor(context.Background(), nil, &grpc.UnaryServerInfo{FullMethod: "/atlas.RetrievalService/SearchCodebase"}, handler); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("missing token status=%s want=%s", status.Code(err), codes.Unauthenticated)
	}
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(serviceAuthorizationHeader, "Bearer wrong"))
	if _, err := interceptor(ctx, nil, &grpc.UnaryServerInfo{FullMethod: "/atlas.RetrievalService/SearchCodebase"}, handler); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("wrong token status=%s want=%s", status.Code(err), codes.Unauthenticated)
	}
	ctx = metadata.NewIncomingContext(context.Background(), metadata.Pairs(serviceAuthorizationHeader, "Bearer service-secret-fixture"))
	if _, err := interceptor(ctx, nil, &grpc.UnaryServerInfo{FullMethod: "/atlas.RetrievalService/SearchCodebase"}, handler); err != nil || !called {
		t.Fatalf("valid token handler result: err=%v called=%v", err, called)
	}
}

func TestServiceGRPCHealthIsPublicAndUnconfiguredRetrievalIsDenied(t *testing.T) {
	called := false
	handler := func(context.Context, any) (any, error) {
		called = true
		return "ok", nil
	}
	info := &grpc.UnaryServerInfo{FullMethod: "/atlas.RetrievalService/Health"}
	if _, err := serviceGRPCUnaryAuthInterceptor("")(context.Background(), nil, info, handler); err != nil || !called {
		t.Fatalf("public health result: err=%v called=%v", err, called)
	}
	called = false
	info.FullMethod = "/atlas.RetrievalService/SearchCodebase"
	_, err := serviceGRPCUnaryAuthInterceptor("")(context.Background(), nil, info, handler)
	if status.Code(err) != codes.Unauthenticated || called {
		t.Fatalf("unconfigured retrieval result: status=%s called=%v", status.Code(err), called)
	}
}

type authTestServerStream struct{ ctx context.Context }

func (s authTestServerStream) SetHeader(metadata.MD) error  { return nil }
func (s authTestServerStream) SendHeader(metadata.MD) error { return nil }
func (s authTestServerStream) SetTrailer(metadata.MD)       {}
func (s authTestServerStream) Context() context.Context     { return s.ctx }
func (s authTestServerStream) SendMsg(any) error            { return nil }
func (s authTestServerStream) RecvMsg(any) error            { return nil }

func TestServiceGRPCStreamAuth(t *testing.T) {
	called := false
	handler := func(any, grpc.ServerStream) error {
		called = true
		return nil
	}
	interceptor := serviceGRPCStreamAuthInterceptor("service-secret-fixture")
	info := &grpc.StreamServerInfo{FullMethod: "/atlas.RetrievalService/StreamCodebase"}
	if err := interceptor(nil, authTestServerStream{ctx: context.Background()}, info, handler); status.Code(err) != codes.Unauthenticated || called {
		t.Fatalf("missing stream token: status=%s called=%v", status.Code(err), called)
	}
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(serviceAuthorizationHeader, "Bearer service-secret-fixture"))
	if err := interceptor(nil, authTestServerStream{ctx: ctx}, info, handler); err != nil || !called {
		t.Fatalf("valid stream token: err=%v called=%v", err, called)
	}
}

func containsAuthCode(body, code string) bool {
	return strings.Contains(body, code)
}
