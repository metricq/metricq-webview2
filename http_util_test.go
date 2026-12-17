package main

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"path"
	"regexp"
	"strings"
	"testing"
	"testing/fstest"
)

func testServer(extra string) http.Handler {
	return versionedFileServer(fstest.MapFS{
		"index.html":   {Data: []byte(`<link href="style.css?v=19"><script src="js/main.js?v=8"></script><script src="vendor/a/1/a.js?v=3"></script>`)},
		"style.css":    {Data: []byte(`@import url("css/base.css?v=18");`)},
		"css/base.css": {Data: []byte("body{}")},
		"js/main.js": {Data: []byte(`import { a } from "./a.js";
import "./b.mjs";
const m = await import("./c.js");` + extra)},
		"js/a.js":           {Data: []byte("export const a=1")},
		"vendor/x/1.0/x.js": {Data: []byte("v")},
	})
}

func do(h http.Handler, p, inm string) *httptest.ResponseRecorder {
	req := httptest.NewRequest("GET", p, nil)
	if inm != "" {
		req.Header.Set("If-None-Match", inm)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestVersionedFileServer(t *testing.T) {
	h := testServer("")
	idx := do(h, "/", "")
	ver := regexp.MustCompile(`style\.css\?v=([0-9a-f]+)`).FindStringSubmatch(idx.Body.String())
	if ver == nil {
		t.Fatalf("index not stamped: %s", idx.Body.String())
	}
	v := ver[1]
	body := idx.Body.String()
	for _, want := range []string{"js/main.js?v=" + v} {
		if !strings.Contains(body, want) {
			t.Errorf("index missing %q in %s", want, body)
		}
	}
	if cc := idx.Header().Get("Cache-Control"); !strings.Contains(cc, "max-age=300") {
		t.Errorf("index cache-control %q", cc)
	}
	if css := do(h, "/style.css?v="+v, "").Body.String(); !strings.Contains(css, "css/base.css?v="+v) {
		t.Errorf("css not stamped: %s", css)
	}
	js := do(h, "/js/main.js?v="+v, "")
	for _, want := range []string{`"./a.js?v=` + v + `"`, `"./b.mjs?v=` + v + `"`, `import("./c.js?v=` + v + `")`} {
		if !strings.Contains(js.Body.String(), want) {
			t.Errorf("js missing %q in %s", want, js.Body.String())
		}
	}
	if cc := js.Header().Get("Cache-Control"); !strings.Contains(cc, "immutable") {
		t.Errorf("current-version js should be immutable, got %q", cc)
	}
	if cc := do(h, "/js/main.js?v=old", "").Header().Get("Cache-Control"); strings.Contains(cc, "immutable") {
		t.Errorf("stale version must not be immutable: %q", cc)
	}
	if cc := do(h, "/vendor/x/1.0/x.js", "").Header().Get("Cache-Control"); !strings.Contains(cc, "immutable") {
		t.Errorf("vendor should be immutable: %q", cc)
	}
	if rec := do(h, "/js/a.js", js.Header().Get("ETag")); rec.Code != http.StatusNotModified && rec.Code != 200 {
		t.Errorf("unexpected %d", rec.Code)
	}
	et := do(h, "/js/a.js", "").Header().Get("ETag")
	if do(h, "/js/a.js", et).Code != http.StatusNotModified {
		t.Error("want 304")
	}
	if do(h, "/nope.js", "").Code != 404 {
		t.Error("want 404")
	}
}

func TestVersionChangesWithContent(t *testing.T) {
	re := regexp.MustCompile(`main\.js\?v=([0-9a-f]+)`)
	a := re.FindStringSubmatch(do(testServer(""), "/", "").Body.String())[1]
	b := re.FindStringSubmatch(do(testServer("//x"), "/", "").Body.String())[1]
	if a == b {
		t.Fatal("version should change when a file changes")
	}
}

func TestEmbeddedFrontendFullyStamped(t *testing.T) {
	sub, err := fs.Sub(webFS, "web")
	if err != nil {
		t.Fatal(err)
	}
	h := versionedFileServer(sub)
	v := regexp.MustCompile(`js/main\.js\?v=([0-9a-f]+)`).FindStringSubmatch(do(h, "/", "").Body.String())
	if v == nil {
		t.Fatal("index.html main.js not stamped")
	}
	ref := regexp.MustCompile(`"(\.\.?/[^"?]+\.m?js)(\?v=[0-9a-f]+)?"`)
	_ = fs.WalkDir(sub, "js", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		body := do(h, "/"+p+"?v="+v[1], "").Body.String()
		for _, m := range ref.FindAllStringSubmatch(body, -1) {
			if m[2] != "?v="+v[1] {
				t.Errorf("%s: unstamped import %s", p, m[0])
			}
			// Imports resolve relative to the importing module's directory.
			if rec := do(h, "/"+path.Join(path.Dir(p), m[1]), ""); rec.Code != 200 {
				t.Errorf("%s: import %s -> %d", p, m[1], rec.Code)
			}
		}
		return nil
	})
}
