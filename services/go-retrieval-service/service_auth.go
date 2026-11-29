package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"strings"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

const serviceAuthorizationHeader = "authorization"

func hasValidServiceBearer(configuredToken, authorization string) bool {
	expected := strings.TrimSpace(configuredToken)
	parts := strings.SplitN(strings.TrimSpace(authorization), " ", 2)
	if expected == "" || len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
		return false
	}
	provided := strings.TrimSpace(parts[1])
	if provided == "" || len(provided) != len(expected) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(provided), []byte(expected)) == 1
}

func serviceHTTPAuthMiddleware(configuredToken string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Health is intentionally public for container readiness. All data and
		// diagnostics routes require the shared service credential.
		if r.Method == http.MethodGet && r.URL.Path == "/health" {
			next.ServeHTTP(w, r)
			return
		}
		if strings.TrimSpace(configuredToken) == "" {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusServiceUnavailable)
			_ = json.NewEncoder(w).Encode(map[string]string{"error_code": "SERVICE_AUTH_NOT_CONFIGURED"})
			return
		}
		if !hasValidServiceBearer(configuredToken, r.Header.Get(serviceAuthorizationHeader)) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusUnauthorized)
			_ = json.NewEncoder(w).Encode(map[string]string{"error_code": "SERVICE_AUTH_REQUIRED"})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func serviceGRPCUnaryAuthInterceptor(configuredToken string) grpc.UnaryServerInterceptor {
	return func(ctx context.Context, req any, info *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (any, error) {
		if isPublicRetrievalHealthMethod(info.FullMethod) {
			return handler(ctx, req)
		}
		if !hasValidGRPCServiceBearer(configuredToken, ctx) {
			return nil, status.Error(codes.Unauthenticated, serviceAuthFailureCode(configuredToken))
		}
		return handler(ctx, req)
	}
}

func serviceGRPCStreamAuthInterceptor(configuredToken string) grpc.StreamServerInterceptor {
	return func(srv any, stream grpc.ServerStream, info *grpc.StreamServerInfo, handler grpc.StreamHandler) error {
		if isPublicRetrievalHealthMethod(info.FullMethod) {
			return handler(srv, stream)
		}
		if !hasValidGRPCServiceBearer(configuredToken, stream.Context()) {
			return status.Error(codes.Unauthenticated, serviceAuthFailureCode(configuredToken))
		}
		return handler(srv, stream)
	}
}

func isPublicRetrievalHealthMethod(fullMethod string) bool {
	return strings.HasSuffix(fullMethod, "/Health")
}

func hasValidGRPCServiceBearer(configuredToken string, ctx context.Context) bool {
	md, ok := metadata.FromIncomingContext(ctx)
	if !ok {
		return false
	}
	values := md.Get(serviceAuthorizationHeader)
	return len(values) == 1 && hasValidServiceBearer(configuredToken, values[0])
}

func serviceAuthFailureCode(configuredToken string) string {
	if strings.TrimSpace(configuredToken) == "" {
		return "SERVICE_AUTH_NOT_CONFIGURED"
	}
	return "SERVICE_AUTH_REQUIRED"
}
