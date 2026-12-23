// Read-only Go declaration inspection for Wave 48. No package execution.
package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"strings"
)

type request struct {
	Root string   `json:"root"`
	Refs []string `json:"refs"`
}
type declaration struct {
	Name              string `json:"name"`
	QualifiedName     string `json:"qualifiedName"`
	Kind              string `json:"kind"`
	ByteStart         int    `json:"byteStart"`
	ByteEnd           int    `json:"byteEnd"`
	Signature         string `json:"signature"`
	DeclarationSha256 string `json:"declarationSha256"`
}

func digest(b []byte) string { return fmt.Sprintf("%x", sha256.Sum256(b)) }
func inspect(root, ref string) any {
	full, err := filepath.EvalSymlinks(filepath.Join(root, ref))
	if err != nil {
		return map[string]string{"error": "SOURCE_UNAVAILABLE"}
	}
	rel, err := filepath.Rel(root, full)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return map[string]string{"error": "SOURCE_SCOPE"}
	}
	data, err := os.ReadFile(full)
	if err != nil || len(data) > 2000000 {
		return map[string]string{"error": "SOURCE_UNAVAILABLE"}
	}
	fs := token.NewFileSet()
	file, err := parser.ParseFile(fs, ref, data, parser.ParseComments)
	if err != nil {
		return map[string]string{"error": "GO_PARSE_FAILED"}
	}
	out := []declaration{}
	for _, item := range file.Decls {
		fn, ok := item.(*ast.FuncDecl)
		if !ok {
			continue
		}
		start, end := fs.PositionFor(fn.Pos(), false).Offset, fs.PositionFor(fn.End(), false).Offset
		if start < 0 || end > len(data) || start >= end {
			return map[string]string{"error": "GO_SPAN_INVALID"}
		}
		name, kind := fn.Name.Name, "function"
		qualified := name
		if fn.Recv != nil && len(fn.Recv.List) > 0 {
			kind = "method"
			a, b := fs.PositionFor(fn.Recv.List[0].Type.Pos(), false).Offset, fs.PositionFor(fn.Recv.List[0].Type.End(), false).Offset
			qualified = strings.TrimSpace(string(data[a:b])) + "." + name
		}
		sigEnd := end
		if fn.Body != nil {
			sigEnd = fs.PositionFor(fn.Body.Pos(), false).Offset
		}
		out = append(out, declaration{name, qualified, kind, start, end, strings.TrimSpace(string(data[start:sigEnd])), digest(data[start:end])})
	}
	return map[string]any{"sourceRevision": "sha256:" + digest(data), "declarations": out}
}
func main() {
	var req request
	if err := json.NewDecoder(os.Stdin).Decode(&req); err != nil {
		panic(err)
	}
	root, err := filepath.Abs(req.Root)
	if err != nil {
		panic(err)
	}
	root, err = filepath.EvalSymlinks(root)
	if err != nil {
		panic(err)
	}
	result := map[string]any{}
	for _, ref := range req.Refs {
		result[ref] = inspect(root, ref)
	}
	if err = json.NewEncoder(os.Stdout).Encode(result); err != nil {
		panic(err)
	}
}
