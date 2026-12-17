package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"log"
	"net/http"
	"path"
	"regexp"
	"sort"
	"strings"
	"time"
)

// withCORS adds permissive CORS headers for the frontend API.
func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// noCacheMiddleware disables browser caching for the wrapped handler. Used for
// WEB_DIR live-reload dev mode, where Go's default http.FileServer only sends
// Last-Modified (no Cache-Control) and browsers can still heuristically cache
// module scripts across edits, silently serving stale JS after a file change.
func noCacheMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

var (
	jsImportRe = regexp.MustCompile(`((?:from\s*|import\s*\(?\s*)")(\.\.?/[^"?]+\.m?js)(?:\?v=[^"]*)?"`)
	assetVerRe = regexp.MustCompile(`(\.(?:css|js|mjs))\?v=[0-9A-Za-z]+`)
)

// versionedFileServer serves an fs.FS (the embedded frontend) with
// content-hash cache busting, so assets can be cached for a long time without
// ever going stale after a deployment.
//
// At startup a build hash is computed over all non-vendor files. It is stamped
// into every local asset reference (index.html script/link URLs, CSS @import,
// relative JS module imports) as "?v=<hash>". Requests carrying the current
// hash get "Cache-Control: public, max-age=1y, immutable"; since the hash
// changes whenever any file changes, a new release yields all-new URLs.
// vendor/ paths contain library versions and are cached long-term as well.
// Everything else (index.html itself, images, unversioned requests) gets a
// short max-age plus an ETag so conditional requests return 304.
func versionedFileServer(fsys fs.FS) http.Handler {
	type entry struct {
		data []byte
		etag string
	}
	raw := map[string][]byte{}
	var names []string
	_ = fs.WalkDir(fsys, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if data, err := fs.ReadFile(fsys, p); err == nil {
			raw[p] = data
			names = append(names, p)
		}
		return nil
	})
	sort.Strings(names)
	h := sha256.New()
	for _, n := range names {
		if strings.HasPrefix(n, "vendor/") {
			continue
		}
		h.Write([]byte(n))
		h.Write([]byte{0})
		h.Write(raw[n])
	}
	version := hex.EncodeToString(h.Sum(nil)[:6])

	files := map[string]entry{}
	for n, data := range raw {
		if !strings.HasPrefix(n, "vendor/") {
			switch path.Ext(n) {
			case ".html":
				data = assetVerRe.ReplaceAll(data, []byte("${1}?v="+version))
			case ".css":
				data = assetVerRe.ReplaceAll(data, []byte("${1}?v="+version))
			case ".js", ".mjs":
				data = jsImportRe.ReplaceAll(data, []byte("${1}${2}?v="+version+`"`))
			}
		}
		sum := sha256.Sum256(data)
		files[n] = entry{data: data, etag: `"` + hex.EncodeToString(sum[:8]) + `"`}
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if name == "" {
			name = "index.html"
		}
		e, ok := files[name]
		if !ok {
			http.NotFound(w, r)
			return
		}
		switch {
		case strings.HasPrefix(name, "vendor/"),
			r.URL.Query().Get("v") == version:
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		default:
			w.Header().Set("Cache-Control", "public, max-age=300")
		}
		w.Header().Set("ETag", e.etag)
		http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(e.data))
	})
}

// loggingMiddleware logs each request before delegating to the wrapped handler.
func loggingMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		log.Printf("%s %s %s", r.Method, r.URL.Path, time.Since(start))
	})
}

// writeJSON writes a JSON response with the supplied HTTP status code.
func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

// writeError writes a JSON error payload with the supplied HTTP status code.
func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}
