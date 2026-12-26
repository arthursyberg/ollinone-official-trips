//go:build integration

package seam2

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/arthursyberg/OllinOne/test/integration/harness"
)

func TestTripsInstallsAndPassesItsHealthCheck(t *testing.T) {
	t.Parallel()
	hub, admin := tripsHub(t)

	started := time.Now()
	r := installTrips(t, admin)
	wantStatus(t, "installing Trips", r, http.StatusCreated)
	var installed struct {
		App struct {
			ID  string `json:"id"`
			URL string `json:"url"`
		} `json:"app"`
	}
	r.JSON(t, &installed)
	if installed.App.ID != tripsID || installed.App.URL != tripsURL {
		t.Fatalf("installed %+v, want %s at %s", installed.App, tripsID, tripsURL)
	}
	// The Hub fails an install whose first health check hasn't passed
	// within 3 minutes; the 201 says it passed in time.
	t.Logf("installed and healthy in %s", time.Since(started).Round(time.Second))

	health := hub.Client(t).WithTimeout(5*time.Second).DoURL(http.MethodGet, tripsURL+"/healthz", nil)
	wantStatus(t, "Trips' health check", health, http.StatusOK)
	if strings.TrimSpace(string(health.Body)) != "ok" {
		t.Fatalf("health check said %q, want ok", health.Body)
	}
}

func TestAUserSignsInThroughTheHubAndSeesTheirUsername(t *testing.T) {
	t.Parallel()
	hub, admin := tripsHub(t)
	wantStatus(t, "installing Trips", installTrips(t, admin), http.StatusCreated)
	inviteUser(t, hub, admin, "bo")

	// A browser not signed in to the Hub is asked to sign in there first,
	// then lands on the Trips page it opened.
	browser := hub.Client(t)
	request := openTrips(t, browser, "/?view=week")
	wantError(t, "continuing before signing in to the Hub", appSignIn(browser, request),
		http.StatusUnauthorized, "not_signed_in")
	wantStatus(t, "bo signing in to the Hub", browser.Post("/api/v1/session", map[string]string{
		"username": "bo", "password": "bo's long password",
	}), http.StatusOK)
	r, at := continueToTrips(t, browser, request)

	if r.StatusCode != http.StatusOK || at.String() != tripsURL+"/?view=week" {
		t.Fatalf("signing in ended at %s with %s, want %s/?view=week", at, r.Status, tripsURL)
	}
	var who struct {
		Username string `json:"username"`
	}
	res := me(browser)
	wantStatus(t, "bo's /api/me", res, http.StatusOK)
	res.JSON(t, &who)
	if who.Username != "bo" {
		t.Fatalf("/api/me says %+v, want bo", who)
	}

	// The session renews with the Hub once its access token runs out.
	passQuarterHour(t, browser)
	wantStatus(t, "bo's /api/me after renewal", me(browser), http.StatusOK)
}

func TestSigningOutEverywhereEndsEverySessionAtTheHubToo(t *testing.T) {
	t.Parallel()
	hub, admin := tripsHub(t)
	wantStatus(t, "installing Trips", installTrips(t, admin), http.StatusCreated)
	bo := inviteUser(t, hub, admin, "bo")
	signInToTrips(t, bo)
	phone := hub.Client(t)
	wantStatus(t, "bo signing in to the Hub on a phone", phone.Post("/api/v1/session", map[string]string{
		"username": "bo", "password": "bo's long password",
	}), http.StatusOK)
	signInToTrips(t, phone)

	r := bo.DoURLWithHeaders(http.MethodPost, tripsURL+"/auth/sign-out",
		map[string]any{"everywhere": true}, http.Header{"Origin": {tripsURL}})
	wantStatus(t, "signing out everywhere", r, http.StatusOK)
	var out struct {
		Next string `json:"next"`
	}
	r.JSON(t, &out)
	if !strings.HasPrefix(out.Next, "https://hub."+harness.Domain+"/oidc/") {
		t.Fatalf("signing out everywhere leads to %q, want the Hub's end-session endpoint", out.Next)
	}
	// The Hub accepts the ID token and the address, and returns to Trips,
	// which doesn't sign bo in again.
	page, at := follow(t, bo, out.Next)
	if page.StatusCode != http.StatusOK || at.Host != "trips."+harness.Domain || at.Path != "/signed-out" {
		t.Fatalf("signing out everywhere ended at %s with %s %s", at, page.Status, page.Body)
	}
	wantStatus(t, "bo's /api/me on the phone", me(phone), http.StatusUnauthorized)
}

func TestRestrictingAUserEndsTheirTripsSessionAtTheNextRenewal(t *testing.T) {
	t.Parallel()
	hub, admin := tripsHub(t)
	wantStatus(t, "installing Trips", installTrips(t, admin), http.StatusCreated)
	bo := inviteUser(t, hub, admin, "bo")
	signInToTrips(t, bo)

	wantStatus(t, "restricting Trips to ana", admin.Do(http.MethodPut, "/api/v1/apps/"+tripsID+"/restriction",
		map[string]any{"restricted": true, "users": []string{"ana"}}), http.StatusOK)

	passQuarterHour(t, bo)
	r := me(bo)
	if r.StatusCode != http.StatusUnauthorized || !strings.Contains(string(r.Body), `"signed_out"`) {
		t.Fatalf("restricted bo's /api/me after renewal: %s %s, want 401 signed_out", r.Status, r.Body)
	}
	// Opening Trips again sends bo to the Hub, which refuses.
	wantError(t, "restricted bo signing in again", appSignIn(bo, openTrips(t, bo, "/")),
		http.StatusForbidden, "app_not_allowed")
}

func TestTripsVerifiesAndConfirmsARealUserDeletionNotice(t *testing.T) {
	t.Parallel()
	hub, admin := tripsHub(t,
		harness.WithEnv("OLLINONE_USER_DELETION_GRACE", "2s"),
		harness.WithEnv("OLLINONE_CHECK_INTERVAL", "1s"),
		harness.WithEnv("OLLINONE_NOTICE_RETRY_MIN", "1s"),
	)
	wantStatus(t, "installing Trips", installTrips(t, admin), http.StatusCreated)
	bo := inviteUser(t, hub, admin, "bo")
	signInToTrips(t, bo)

	// Notices the Hub didn't sign are refused.
	forged := map[string]any{"id": "user.deleted/forged", "type": "user.deleted", "app": tripsID, "subject": "2"}
	outsider := hub.Client(t)
	wantStatus(t, "an unsigned Notice", outsider.DoURL(http.MethodPost, tripsURL+"/ollinone/notices", forged),
		http.StatusUnauthorized)
	wantStatus(t, "a Notice with a bad signature", outsider.DoURLWithHeaders(http.MethodPost, tripsURL+"/ollinone/notices",
		forged, http.Header{"OllinOne-Signature": {strings.Repeat("A", 86) + "=="}}), http.StatusUnauthorized)

	del := admin.Do(http.MethodDelete, "/api/v1/users/bo", nil)
	wantStatus(t, "deleting bo", del, http.StatusAccepted)
	var deletion struct {
		ID string `json:"id"`
	}
	del.JSON(t, &deletion)

	eventually(t, 2*time.Minute, "Trips confirming bo's User Deletion", func() string {
		r := admin.Get("/api/v1/user-deletions")
		wantStatus(t, "listing User Deletions", r, http.StatusOK)
		var list struct {
			Deletions []struct {
				ID       string `json:"id"`
				Complete bool   `json:"complete"`
				Apps     []struct {
					ID          string     `json:"id"`
					Attempts    int        `json:"attempts"`
					LastError   string     `json:"lastError"`
					ConfirmedAt *time.Time `json:"confirmedAt"`
				} `json:"apps"`
			} `json:"deletions"`
		}
		r.JSON(t, &list)
		for _, d := range list.Deletions {
			if d.ID != deletion.ID {
				continue
			}
			for _, a := range d.Apps {
				if a.ID != tripsID {
					continue
				}
				if a.ConfirmedAt != nil && d.Complete {
					return ""
				}
				return fmt.Sprintf("not confirmed yet (attempts %d, last error %q)", a.Attempts, a.LastError)
			}
			return "Trips is not among the deletion's Apps"
		}
		return "the deletion is not listed"
	})

	wantStatus(t, "deleted bo's /api/me", me(bo), http.StatusUnauthorized)
}

// Trips starts on the data the Hub kept, so bo finds the Trip they made
// before the Uninstall.
func TestReinstallingStartsOnTheKeptData(t *testing.T) {
	t.Parallel()
	hub, admin := tripsHub(t)
	wantStatus(t, "installing Trips", installTrips(t, admin), http.StatusCreated)
	bo := inviteUser(t, hub, admin, "bo")
	signInToTrips(t, bo)
	made := bo.DoURLWithHeaders(http.MethodPost, tripsURL+"/api/trips",
		map[string]any{"name": "Maine", "days": 6, "startsOn": "2026-09-12"}, http.Header{"Origin": {tripsURL}})
	wantStatus(t, "making a Trip", made, http.StatusCreated)
	before := tripsOf(t, bo)
	if !strings.Contains(before, `"name":"Maine"`) {
		t.Fatalf("bo's Trips = %s, want Maine", before)
	}
	wantStatus(t, "uninstalling Trips", uninstallTrips(t, admin), http.StatusNoContent)

	kept := keptData(t, admin)
	if len(kept) != 1 || kept[0].AppID != tripsID || kept[0].Bytes == nil || *kept[0].Bytes <= 0 || kept[0].UninstalledAt == nil {
		t.Fatalf("kept App Data after Uninstall = %+v, want Trips'", kept)
	}

	// Trips starts on the kept data: its migrations run again on it.
	wantStatus(t, "reinstalling Trips", installTrips(t, admin), http.StatusCreated)
	if kept := keptData(t, admin); len(kept) != 0 {
		t.Fatalf("kept App Data listed after reinstalling: %+v", kept)
	}
	// The Uninstall took the Hub's tokens for bo's session with it: the
	// session ends at its renewal (not stuck on "Hub unavailable"), and bo
	// signs in again.
	passQuarterHour(t, bo)
	wantStatus(t, "bo's old session after reinstalling", me(bo), http.StatusUnauthorized)
	again := hub.Client(t)
	wantStatus(t, "bo signing in to the Hub", again.Post("/api/v1/session", map[string]string{
		"username": "bo", "password": "bo's long password",
	}), http.StatusOK)
	signInToTrips(t, again)
	var who struct {
		Username string `json:"username"`
	}
	r := me(again)
	wantStatus(t, "bo's /api/me after reinstalling", r, http.StatusOK)
	r.JSON(t, &who)
	if who.Username != "bo" {
		t.Fatalf("/api/me says %+v, want bo", who)
	}
	if after := tripsOf(t, again); after != before {
		t.Fatalf("bo's Trips after reinstalling = %s, want %s", after, before)
	}
}

// tripsOf is the list of Trips that c sees, as Trips sends it.
func tripsOf(t *testing.T, c *harness.Client) string {
	t.Helper()
	r := c.DoURL(http.MethodGet, tripsURL+"/api/trips", nil)
	wantStatus(t, "listing Trips", r, http.StatusOK)
	return string(r.Body)
}

type keptApp struct {
	AppID         string     `json:"appId"`
	UninstalledAt *time.Time `json:"uninstalledAt"`
	Bytes         *int64     `json:"bytes"`
}

func keptData(t *testing.T, admin *harness.Client) []keptApp {
	t.Helper()
	r := admin.Get("/api/v1/kept-data")
	wantStatus(t, "listing kept App Data", r, http.StatusOK)
	var out struct {
		KeptData []keptApp `json:"keptData"`
	}
	r.JSON(t, &out)
	return out.KeptData
}
