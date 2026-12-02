
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";

import {
  getAuth,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";

import {
  getFirestore,
  doc,
  getDoc,
  collection,
  query,
  orderBy,
  limit,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

import { firebaseConfig } from "./firebase-config.js";

const $ = id => document.getElementById(id);

const landing = $("landing");
const loginView = $("login-view");
const appView = $("app-view");

let selectedRole = "parent";
let auth, db, currentUser;
let locations = [];
let alerts = [];

let liveMap, historyMap, liveMarker;
let liveLine, historyLine;
let stopLocations, stopAlerts;

const firebaseReady =
  firebaseConfig.apiKey &&
  !firebaseConfig.apiKey.startsWith("PASTE_") &&
  firebaseConfig.projectId &&
  !firebaseConfig.projectId.startsWith("PASTE_");

$("year").textContent = new Date().getFullYear();

$("today-label").textContent =
  new Date().toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric"
  });

function show(view) {
  landing.classList.toggle("hidden", view !== "landing");
  loginView.classList.toggle("hidden", view !== "login");
  appView.classList.toggle("hidden", view !== "app");
}

function chooseRole(role) {
  selectedRole = role;

  $("login-symbol").textContent =
    role === "admin" ? "⚙" : "⌂";

  $("login-eyebrow").textContent =
    role === "admin" ? "ADMINISTRATOR PORTAL" : "PARENT PORTAL";

  $("login-title").textContent =
    role === "admin" ? "Admin Sign In" : "Parent Sign In";

  $("login-description").textContent =
    role === "admin"
      ? "Sign in to manage the tracker and authorized access."
      : "Sign in to view the GPS tracker shared with you.";

  $("login-message").textContent = "";
  $("login-form").reset();

  show("login");
}

$("parent-entry").addEventListener("click", () => chooseRole("parent"));
$("admin-entry").addEventListener("click", () => chooseRole("admin"));
$("back-home").addEventListener("click", () => show("landing"));

if (firebaseReady) {
  const app = initializeApp(firebaseConfig);

  auth = getAuth(app);
  db = getFirestore(app);

  onAuthStateChanged(auth, async user => {
    if (!user) {
      currentUser = null;
      cleanupListeners();

      if (!appView.classList.contains("hidden")) {
        show("landing");
      }

      return;
    }

    try {
      const snap = await getDoc(
        doc(db, "users", user.uid)
      );

      if (
        !snap.exists() ||
        !["admin", "parent"].includes(snap.data().role)
      ) {
        await signOut(auth);

        $("login-message").textContent =
          "This account has no authorized role. Contact the administrator.";

        show("login");
        return;
      }

      const role = snap.data().role;

      if (role !== selectedRole) {
        await signOut(auth);

        $("login-message").textContent =
          "This account is not authorized for " +
          selectedRole +
          " sign in.";

        show("login");
        return;
      }

      currentUser = {
        ...user,
        role
      };

      enterDashboard();

    } catch (err) {
      console.error(err);

      $("login-message").textContent =
        "Could not verify account permissions. Check Firebase setup.";

      show("login");
    }
  });

} else {
  $("login-message").textContent =
    "Firebase is not configured yet. Add your Firebase web app settings to firebase-config.js.";
}

$("login-form").addEventListener("submit", async e => {
  e.preventDefault();

  const email = $("email").value.trim();
  const password = $("password").value;

  if (!firebaseReady) {
    $("login-message").textContent =
      "Setup needed: add Firebase settings before signing in.";

    return;
  }

  $("login-submit").disabled = true;
  $("login-submit").textContent = "Signing in…";

  try {
    await signInWithEmailAndPassword(
      auth,
      email,
      password
    );

  } catch (err) {
    console.error(err);

    $("login-message").textContent =
      err.code === "auth/invalid-credential"
        ? "Email or password is incorrect."
        : "Sign-in failed: " + (err.code || "check your connection");

  } finally {
    $("login-submit").disabled = false;
    $("login-submit").innerHTML = 'Sign In <span>→</span>';
  }
});

$("logout-button").addEventListener("click", () => signOut(auth));
$("mobile-logout").addEventListener("click", () => signOut(auth));

function enterDashboard() {
  show("app");

  $("user-email").textContent =
    currentUser.email || "Signed in";

  $("user-role").textContent =
    currentUser.role.toUpperCase();

  $("user-avatar").textContent =
    (currentUser.email || "U")[0].toUpperCase();

  $("admin-nav").classList.toggle(
    "hidden",
    currentUser.role !== "admin"
  );

  $("device-id-display").textContent =
    currentUser.role === "admin"
      ? "Configure in Firebase"
      : "ROBO INVENTOR GPS";

  setupMaps();
  startListeners();
}

function setupMaps() {
  if (!window.L) return;

  if (!liveMap) {
    liveMap = L.map("map").setView([20.5937, 78.9629], 5);

    L.tileLayer(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap"
      }
    ).addTo(liveMap);

    liveLine = L.polyline([], {
      color: "#36a5ff",
      weight: 4,
      opacity: 0.85
    }).addTo(liveMap);
  }

  if (!historyMap) {
    historyMap = L.map("history-map").setView(
      [20.5937, 78.9629],
      5
    );

    L.tileLayer(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap"
      }
    ).addTo(historyMap);

    historyLine = L.polyline([], {
      color: "#36a5ff",
      weight: 4,
      opacity: 0.85
    }).addTo(historyMap);
  }

  setTimeout(() => {
    liveMap.invalidateSize();
    historyMap.invalidateSize();
  }, 250);
}

function cleanupListeners() {
  if (stopLocations) stopLocations();
  if (stopAlerts) stopAlerts();

  stopLocations = null;
  stopAlerts = null;
}

function startListeners() {
  cleanupListeners();

  const locRef = query(
    collection(db, "locations"),
    orderBy("timestamp", "desc"),
    limit(300)
  );

  stopLocations = onSnapshot(
    locRef,
    snap => {
      locations = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(validPoint);

      renderLocations();
    },
    err => console.error("Location listener:", err)
  );

  const alertRef = query(
    collection(db, "alerts"),
    orderBy("timestamp", "desc"),
    limit(50)
  );

  stopAlerts = onSnapshot(
    alertRef,
    snap => {
      alerts = snap.docs.map(d => ({
        id: d.id,
        ...d.data()
      }));

      renderAlerts();
    },
    err => console.error("Alert listener:", err)
  );
}

function validPoint(p) {
  return (
    Number.isFinite(Number(p.latitude)) &&
    Number.isFinite(Number(p.longitude)) &&
    Number(p.latitude) >= -90 &&
    Number(p.latitude) <= 90 &&
    Number(p.longitude) >= -180 &&
    Number(p.longitude) <= 180
  );
}

function toDate(v) {
  if (v?.toDate) return v.toDate();
  if (typeof v === "number") return new Date(v);
  if (typeof v === "string") return new Date(v);

  return null;
}

function timeText(v) {
  const d = toDate(v);

  return d && !isNaN(d)
    ? d.toLocaleString()
    : "Unknown";
}

function isFresh(v) {
  const d = toDate(v);

  return (
    d &&
    !isNaN(d) &&
    Date.now() - d.getTime() < 30000 &&
    Date.now() >= d.getTime() - 60000
  );
}

function renderLocations() {
  const latest = locations[0];

  $("point-count").textContent = locations.length;

  if (!latest) {
    $("device-status").textContent = "Waiting";
    $("device-status-note").textContent = "No cloud update received";
    $("gps-status").textContent = "Unknown";
    $("last-update").textContent = "—";
    $("latitude").textContent = "—";
    $("longitude").textContent = "—";
    $("accuracy").textContent = "—";

    return;
  }

  const fresh = isFresh(latest.timestamp);

  $("device-status").textContent =
    fresh ? "Online" : "Offline";

  $("device-status-note").textContent =
    fresh
      ? "Recent cloud update received"
      : "Last update is older than 30 seconds";

  $("gps-status").textContent =
    latest.gpsFix === true
      ? "Fixed"
      : latest.gpsFix === false
        ? "No fix"
        : "Reported";

  $("gps-note").textContent =
    latest.satellites != null
      ? `${latest.satellites} satellites`
      : "GPS fix reported by device";

  $("last-update").textContent =
    timeText(latest.timestamp);

  $("latitude").textContent =
    Number(latest.latitude).toFixed(6);

  $("longitude").textContent =
    Number(latest.longitude).toFixed(6);

  $("accuracy").textContent =
    latest.accuracy != null
      ? `${latest.accuracy} m`
      : "Not supplied";

  const pts = locations
    .slice()
    .reverse()
    .map(p => [
      Number(p.latitude),
      Number(p.longitude)
    ]);

  if (liveMap && pts.length) {
    liveLine.setLatLngs(pts);

    if (!liveMarker) {
      liveMarker = L.marker(pts[pts.length - 1]).addTo(liveMap);
    } else {
      liveMarker.setLatLng(pts[pts.length - 1]);
    }

    liveMarker.bindPopup(
      `<b>ROBO INVENTOR GPS</b><br>
      ${Number(latest.latitude).toFixed(6)},
      ${Number(latest.longitude).toFixed(6)}<br>
      ${timeText(latest.timestamp)}`
    );

    if (fresh) {
      liveMap.panTo(pts[pts.length - 1]);
    }
  }

  if (historyMap && pts.length) {
    historyLine.setLatLngs(pts);
    historyMap.fitBounds(historyLine.getBounds().pad(0.15));
  }

  $("recent-table").innerHTML =
    locations.slice(0, 8).map(p => `
      <tr>
        <td>${escapeHtml(timeText(p.timestamp))}</td>
        <td>${Number(p.latitude).toFixed(6)}</td>
        <td>${Number(p.longitude).toFixed(6)}</td>
        <td>${p.gpsFix === true ? "Fixed" : "—"}</td>
      </tr>
    `).join("") ||
    '<tr><td colspan="4" class="empty-cell">No points yet.</td></tr>';

  $("history-table").innerHTML =
    locations.map(p => `
      <tr>
        <td>${escapeHtml(timeText(p.timestamp))}</td>
        <td>${Number(p.latitude).toFixed(6)}</td>
        <td>${Number(p.longitude).toFixed(6)}</td>
        <td>${p.accuracy == null
          ? "—"
          : escapeHtml(String(p.accuracy) + " m")}</td>
      </tr>
    `).join("") ||
    '<tr><td colspan="4" class="empty-cell">No route points yet.</td></tr>';
}

function renderAlerts() {
  $("alert-count").textContent = alerts.length;

  if (!alerts.length) {
    $("latest-sos").textContent = "No SOS alerts received.";
    $("alerts-list").textContent = "No SOS alerts received.";

    return;
  }

  const latest = alerts[0];

  $("latest-sos").textContent =
    `SOS received: ${timeText(latest.timestamp)}`;

  $("alerts-list").innerHTML = alerts.map(a => `
    <div class="info-row">
      <span>${escapeHtml(timeText(a.timestamp))}</span>
      <b>${
        validPoint(a)
          ? `${Number(a.latitude).toFixed(6)}, ${Number(a.longitude).toFixed(6)}`
          : "SOS event received"
      }</b>
    </div>
  `).join("");
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function switchPage(page) {
  const pages = [
    "overview",
    "history",
    "alerts",
    "device",
    "users"
  ];

  pages.forEach(p => {
    $(p + "-page").classList.toggle("hidden", p !== page);
  });

  document.querySelectorAll(".nav-item").forEach(b => {
    b.classList.toggle("active", b.dataset.page === page);
  });

  const titles = {
    overview: [
      "Overview",
      "Monitor the latest device location and connection."
    ],
    history: [
      "Route History",
      "Explore recorded GPS points and travelled routes."
    ],
    alerts: [
      "SOS Alerts",
      "Review emergency events received from the tracker."
    ],
    device: [
      "Device Settings",
      "Review the tracker and cloud connection settings."
    ],
    users: [
      "Parent Access",
      "Manage authorized parent account access."
    ]
  };

  $("page-title").textContent = titles[page][0];
  $("page-subtitle").textContent = titles[page][1];

  if (page === "history" && historyMap) {
    setTimeout(() => historyMap.invalidateSize(), 200);
  }
}

document.querySelectorAll("[data-page]").forEach(b => {
  b.addEventListener("click", () => switchPage(b.dataset.page));
});

$("refresh-history").addEventListener("click", () => {
  if (historyMap) historyMap.invalidateSize();
});

show("landing");
