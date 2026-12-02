package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestRevalidatingFileServer(t *testing.T) {
	h := revalidatingFileServer(fstest.MapFS{
		"index.html":        {Data: []byte("<html>")},
		"js/main.js":        {Data: []byte("a")},
		"vendor/x/1.0/x.js": {Data: []byte("v")},
	})
	get := func(p, inm string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("GET", p, nil)
		if inm != "" {
			req.Header.Set("If-None-Match", inm)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}
	rec := get("/js/main.js", "")
	if rec.Code != 200 || rec.Header().Get("ETag") == "" || rec.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("unexpected: %d %v", rec.Code, rec.Header())
	}
	if rec2 := get("/js/main.js", rec.Header().Get("ETag")); rec2.Code != http.StatusNotModified {
		t.Fatalf("want 304, got %d", rec2.Code)
	}
	if rec := get("/", ""); rec.Header().Get("ETag") == "" {
		t.Fatal("index should have ETag")
	}
	if rec := get("/vendor/x/1.0/x.js", ""); rec.Header().Get("Cache-Control") == "no-cache" {
		t.Fatal("vendor should be cached long-term")
	}
}
