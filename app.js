
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

import {
  getAuth,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

import {
  getFirestore,
  doc,
  getDoc,
  collection,
  query,
  orderBy,
  limit,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import { firebaseConfig } from "./firebase-config.js";

// ================================================
// ROBO INVENTOR GPS TRACKER
// ================================================

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const $ = (id) => document.getElementById(id);

let selectedRole = "parent";
let loginAttemptRole = null;
let currentUser = null;
let currentUserRole = null;

let unsubscribeLocations = null;
let unsubscribeAlerts = null;

let trackerMap = null;
let historyMap = null;
let currentMarker = null;
let routeLine = null;
let historyLine = null;
let alertMarkers = [];

let latestLocation = null;
let locationHistory = [];
let latestAlerts = [];

// ================================================
// BASIC HELPERS
// ================================================

function setText(id, value) {
  const node = $(id);
  if (node) node.textContent = value;
}

function show(id) {
  const node = $(id);
  if (node) node.classList.remove("hidden");
}

function hide(id) {
  const node = $(id);
  if (node) node.classList.add("hidden");
}

function setMessage(message) {
  setText("login-message", message);
}

function showLanding() {
  show("landing");
  hide("login-view");
  hide("app-view");
}

function showLogin() {
  hide("landing");
  show("login-view");
  hide("app-view");
}

function showDashboard() {
  hide("landing");
  hide("login-view");
  show("app-view");

  setTimeout(() => {
    if (trackerMap) trackerMap.invalidateSize();
    if (historyMap) historyMap.invalidateSize();
  }, 200);
}

// ================================================
// ROLE SELECTION
// ================================================

function chooseRole(role) {
  if (role !== "parent" && role !== "admin") return;

  selectedRole = role;
  loginAttemptRole = role;

  setText(
    "login-symbol",
    role === "admin" ? "⚙" : "⌂"
  );

  setText(
    "login-eyebrow",
    role === "admin" ? "ADMIN PORTAL" : "PARENT PORTAL"
  );

  setText(
    "login-title",
    role === "admin" ? "Admin Sign In" : "Parent Sign In"
  );

  setText(
    "login-description",
    role === "admin"
      ? "Sign in to manage your GPS tracker."
      : "Sign in to view the GPS tracker shared with you."
  );

  if ($("login-form")) $("login-form").reset();

  setMessage("");
  showLogin();
}

$("parent-entry")?.addEventListener("click", () => {
  chooseRole("parent");
});

$("admin-entry")?.addEventListener("click", () => {
  chooseRole("admin");
});

$("back-home")?.addEventListener("click", () => {
  loginAttemptRole = null;
  setMessage("");
  showLanding();
});

// ================================================
// LOGIN
// ================================================

$("login-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();

  const email = $("email")?.value.trim();
  const password = $("password")?.value;
  const button = $("login-submit");

  if (!email || !password) {
    setMessage("Please enter your email and password.");
    return;
  }

  if (!auth || !db) {
    setMessage("Firebase connection is not ready.");
    return;
  }

  loginAttemptRole = selectedRole;

  if (button) {
    button.disabled = true;
    button.textContent = "Signing in...";
  }

  setMessage("Connecting securely to Firebase...");

  try {
    await signInWithEmailAndPassword(auth, email, password);
    // onAuthStateChanged verifies the account role.
  } catch (error) {
    console.error("Login error:", error);
    setMessage(friendlyError(error));
    loginAttemptRole = null;
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = 'Sign In <span>→</span>';
    }
  }
});

// ================================================
// ROLE VERIFICATION
// ================================================

async function verifyUserRole(user, expectedRole = null) {
  const userRef = doc(db, "users", user.uid);
  const userSnap = await getDoc(userRef);

  if (!userSnap.exists()) {
    throw new Error(
      "No role is configured for this account. Contact the administrator."
    );
  }

  const userData = userSnap.data();

  // Accept Admin, admin, ADMIN, Parent, and parent.
  const role = String(userData.role || "").trim().toLowerCase();

  if (role !== "admin" && role !== "parent") {
    throw new Error("This account has an invalid role.");
  }

  if (
    expectedRole &&
    role !== String(expectedRole).trim().toLowerCase()
  ) {
    throw new Error(
      `This account is not registered as ${expectedRole}.`
    );
  }

  currentUser = user;
  currentUserRole = role;
  loginAttemptRole = null;

  setText("user-email", user.email || "Signed in");
  setText("user-role", role.toUpperCase());

  setText(
    "user-avatar",
    (user.email || "U").charAt(0).toUpperCase()
  );

  if (role === "admin") {
    show("admin-nav");
  } else {
    hide("admin-nav");
  }

  showDashboard();
  startTrackerListeners();
  initializeMap();
  updateDashboard();
}

// ================================================
// AUTH SESSION
// ================================================

onAuthStateChanged(auth, async (user) => {
  if (user) {
    try {
      await verifyUserRole(user, loginAttemptRole);
    } catch (error) {
      console.error("Account verification failed:", error);

      setMessage(error.message || "Unable to verify account.");

      stopTrackerListeners();

      try {
        await signOut(auth);
      } catch (signOutError) {
        console.error(signOutError);
      }

      currentUser = null;
      currentUserRole = null;
      loginAttemptRole = null;

      showLogin();
      setMessage(error.message || "Unable to verify account.");
    }
  } else {
    currentUser = null;
    currentUserRole = null;

    stopTrackerListeners();

    if (!loginAttemptRole) {
      showLanding();
    }
  }
});

// ================================================
// LOGOUT
// ================================================

async function logout() {
  try {
    stopTrackerListeners();
    await signOut(auth);
    loginAttemptRole = null;
    showLanding();
  } catch (error) {
    console.error("Logout error:", error);
    alert("Unable to sign out. Please try again.");
  }
}

$("logout-button")?.addEventListener("click", logout);
$("mobile-logout")?.addEventListener("click", logout);

// ================================================
// FIRESTORE LIVE LISTENERS
// ================================================

function startTrackerListeners() {
  stopTrackerListeners();

  const locationsQuery = query(
    collection(db, "locations"),
    orderBy("timestamp", "desc"),
    limit(300)
  );

  unsubscribeLocations = onSnapshot(
    locationsQuery,
    (snapshot) => {
      const locations = [];

      snapshot.forEach((item) => {
        const data = item.data();

        const latitude = Number(data.latitude);
        const longitude = Number(data.longitude);

        if (
          Number.isFinite(latitude) &&
          Number.isFinite(longitude) &&
          latitude >= -90 &&
          latitude <= 90 &&
          longitude >= -180 &&
          longitude <= 180
        ) {
          locations.push({
            id: item.id,
            ...data,
            latitude,
            longitude
          });
        }
      });

      locationHistory = locations;
      latestLocation = locations.length ? locations[0] : null;

      updateDashboard();
      updateMap();
      displayRecentLocations();
      displayHistory();
    },
    (error) => {
      console.error("Location listener error:", error);
      setText("device-status", "Cloud connection error");
      setText("device-status-note", error.message);
    }
  );

  const alertsQuery = query(
    collection(db, "alerts"),
    orderBy("timestamp", "desc"),
    limit(100)
  );

  unsubscribeAlerts = onSnapshot(
    alertsQuery,
    (snapshot) => {
      latestAlerts = [];

      snapshot.forEach((item) => {
        latestAlerts.push({
          id: item.id,
          ...item.data()
        });
      });

      displayAlerts(latestAlerts);
      updateAlertMarkers(latestAlerts);
    },
    (error) => {
      console.error("Alert listener error:", error);
      setText("latest-sos", "Unable to load SOS alerts.");
    }
  );
}

function stopTrackerListeners() {
  if (unsubscribeLocations) {
    unsubscribeLocations();
    unsubscribeLocations = null;
  }

  if (unsubscribeAlerts) {
    unsubscribeAlerts();
    unsubscribeAlerts = null;
  }
}

// ================================================
// DATE HELPERS
// ================================================

function timestampToDate(value) {
  if (!value) return null;

  if (typeof value.toDate === "function") {
    return value.toDate();
  }

  if (typeof value === "number") {
    return new Date(value < 1000000000000 ? value * 1000 : value);
  }

  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  if (value.seconds) {
    return new Date(value.seconds * 1000);
  }

  return null;
}

function formatDate(value) {
  const date = timestampToDate(value);
  return date ? date.toLocaleString() : "Unknown";
}

function isFresh(value) {
  const date = timestampToDate(value);
  if (!date) return false;

  const age = Date.now() - date.getTime();
  return age >= 0 && age <= 30000;
}

// ================================================
// DASHBOARD
// ================================================

function updateDashboard() {
  setText("today-label", new Date().toLocaleDateString());
  setText("year", new Date().getFullYear());

  setText("point-count", locationHistory.length);

  if (!latestLocation) {
    setText("device-status", "Waiting");
    setText("device-status-note", "No cloud update received");
    setText("gps-status", "Unknown");
    setText("gps-note", "Waiting for GPS data");
    setText("last-update", "—");
    setText("latitude", "—");
    setText("longitude", "—");
    setText("accuracy", "—");
    return;
  }

  const data = latestLocation;
  const fresh = isFresh(data.timestamp);

  setText("device-status", fresh ? "Online" : "Offline");

  setText(
    "device-status-note",
    fresh
      ? "Recent cloud update received"
      : "Last update is older than 30 seconds"
  );

  setText(
    "gps-status",
    data.gpsFix === true ? "GPS Fixed" : "No Fix"
  );

  setText(
    "gps-note",
    data.gpsFix === true
      ? "GPS fix reported by device"
      : "GPS fix not confirmed"
  );

  setText("last-update", formatDate(data.timestamp));
  setText("latitude", data.latitude.toFixed(6));
  setText("longitude", data.longitude.toFixed(6));

  setText(
    "accuracy",
    data.accuracy != null ? `${data.accuracy} m` : "—"
  );
}

// ================================================
// RECENT LOCATION TABLE
// ================================================

function displayRecentLocations() {
  const table = $("recent-table");
  if (!table) return;

  table.replaceChildren();

  if (!locationHistory.length) {
    table.innerHTML =
      '<tr><td colspan="4" class="empty-cell">Waiting for the first GPS update.</td></tr>';
    return;
  }

  locationHistory.slice(0, 8).forEach((point) => {
    const row = document.createElement("tr");

    [
      formatDate(point.timestamp),
      point.latitude.toFixed(6),
      point.longitude.toFixed(6),
      point.gpsFix === true ? "Yes" : "No / Unknown"
    ].forEach((value) => {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.appendChild(cell);
    });

    table.appendChild(row);
  });
}

// ================================================
// ROUTE HISTORY
// ================================================

function displayHistory() {
  const table = $("history-table");
  if (!table) return;

  table.replaceChildren();

  if (!locationHistory.length) {
    table.innerHTML =
      '<tr><td colspan="4" class="empty-cell">No route points yet.</td></tr>';
    return;
  }

  locationHistory.forEach((point) => {
    const row = document.createElement("tr");

    [
      formatDate(point.timestamp),
      point.latitude.toFixed(6),
      point.longitude.toFixed(6),
      point.accuracy != null ? `${point.accuracy} m` : "—"
    ].forEach((value) => {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.appendChild(cell);
    });

    table.appendChild(row);
  });

  updateHistoryMap();
}

$("refresh-history")?.addEventListener("click", () => {
  displayHistory();
  updateHistoryMap();
});

// ================================================
// MAP INITIALIZATION
// ================================================

function initializeMap() {
  if (typeof L === "undefined") {
    console.warn("Leaflet map library not available.");
    return;
  }

  if (!trackerMap && $("map")) {
    trackerMap = L.map("map").setView([20.5937, 78.9629], 5);

    L.tileLayer(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 19
      }
    ).addTo(trackerMap);

    routeLine = L.polyline([], {
      color: "#168cff",
      weight: 4
    }).addTo(trackerMap);
  }

  if (!historyMap && $("history-map")) {
    historyMap = L.map("history-map").setView(
      [20.5937, 78.9629],
      5
    );

    L.tileLayer(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 19
      }
    ).addTo(historyMap);

    historyLine = L.polyline([], {
      color: "#168cff",
      weight: 4
    }).addTo(historyMap);
  }

  updateMap();
  updateHistoryMap();
}

// ================================================
// LIVE MAP UPDATE
// ================================================

function updateMap() {
  if (!trackerMap) return;

  const routePoints = locationHistory
    .filter((point) => point.gpsFix === true)
    .map((point) => [point.latitude, point.longitude])
    .reverse();

  if (routeLine) {
    routeLine.setLatLngs(routePoints);
  }

  if (!latestLocation) return;

  const data = latestLocation;
  const position = [data.latitude, data.longitude];

  if (!isFresh(data.timestamp) || data.gpsFix !== true) {
    if (currentMarker) {
      trackerMap.removeLayer(currentMarker);
      currentMarker = null;
    }
  } else {
    if (!currentMarker) {
      currentMarker = L.marker(position).addTo(trackerMap);
    } else {
      currentMarker.setLatLng(position);
    }

    currentMarker.bindPopup(
      `<b>Latest confirmed GPS fix</b><br>
      Latitude: ${data.latitude.toFixed(6)}<br>
      Longitude: ${data.longitude.toFixed(6)}<br>
      Updated: ${formatDate(data.timestamp)}`
    );

    trackerMap.panTo(position);
  }
}

function updateHistoryMap() {
  if (!historyMap || !historyLine) return;

  const points = locationHistory
    .filter((point) => point.gpsFix === true)
    .map((point) => [point.latitude, point.longitude])
    .reverse();

  historyLine.setLatLngs(points);

  if (points.length > 0) {
    historyMap.fitBounds(points, { padding: [30, 30] });
  }
}

// ================================================
// SOS ALERTS
// ================================================

function displayAlerts(alerts) {
  const container = $("alerts-list");
  if (!container) return;

  container.replaceChildren();

  setText("alert-count", alerts.length);

  if (!alerts.length) {
    container.textContent = "No SOS alerts received.";
    setText("latest-sos", "No SOS alerts received.");
    return;
  }

  const latest = alerts[0];

  setText(
    "latest-sos",
    `${latest.message || "SOS Alert"} — ${formatDate(latest.timestamp)}`
  );

  alerts.forEach((alert) => {
    const card = document.createElement("div");
    card.className = "alert-card";

    const heading = document.createElement("strong");
    heading.textContent = alert.message || "SOS Alert";

    const time = document.createElement("p");
    time.textContent = formatDate(alert.timestamp);

    card.append(heading, time);
    container.appendChild(card);
  });
}

function updateAlertMarkers(alerts) {
  if (!trackerMap || typeof L === "undefined") return;

  alertMarkers.forEach((marker) => {
    trackerMap.removeLayer(marker);
  });

  alertMarkers = [];

  alerts.forEach((alert) => {
    const latitude = Number(alert.latitude);
    const longitude = Number(alert.longitude);

    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return;
    }

    const marker = L.marker([latitude, longitude])
      .addTo(trackerMap)
      .bindPopup(
        `SOS Alert<br>${formatDate(alert.timestamp)}`
      );

    alertMarkers.push(marker);
  });
}

// ================================================
// WEBSITE NAVIGATION
// ================================================

const pages = {
  overview: {
    title: "Overview",
    subtitle: "Monitor the latest device location and connection.",
    element: "overview-page"
  },
  history: {
    title: "Route History",
    subtitle: "Review recorded GPS locations.",
    element: "history-page"
  },
  alerts: {
    title: "SOS Alerts",
    subtitle: "View emergency events reported by the tracker.",
    element: "alerts-page"
  },
  device: {
    title: "Device Settings",
    subtitle: "View tracker connection information.",
    element: "device-page",
    adminOnly: true
  },
  users: {
    title: "Parent Access",
    subtitle: "Manage authorized parent access.",
    element: "users-page",
    adminOnly: true
  }
};

function openPage(pageName) {
  const page = pages[pageName];
  if (!page) return;

  if (page.adminOnly && currentUserRole !== "admin") {
    alert("Administrator access required.");
    return;
  }

  Object.values(pages).forEach((item) => hide(item.element));

  show(page.element);

  setText("page-title", page.title);
  setText("page-subtitle", page.subtitle);

  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle(
      "active",
      button.dataset.page === pageName
    );
  });

  if (pageName === "history") {
    setTimeout(() => {
      initializeMap();
      if (historyMap) historyMap.invalidateSize();
      updateHistoryMap();
    }, 200);
  }

  if (pageName === "overview") {
    setTimeout(() => {
      if (trackerMap) trackerMap.invalidateSize();
      updateMap();
    }, 200);
  }
}

document.querySelectorAll("[data-page]").forEach((button) => {
  button.addEventListener("click", () => {
    openPage(button.dataset.page);
  });
});

// ================================================
// PERIODIC FRESHNESS CHECK
// ================================================

setInterval(() => {
  if (currentUser) {
    updateDashboard();
    updateMap();
  }
}, 5000);

// ================================================
// ERROR MESSAGES
// ================================================

function friendlyError(error) {
  const messages = {
    "auth/invalid-credential": "Incorrect email or password.",
    "auth/user-not-found": "Account not found.",
    "auth/wrong-password": "Incorrect password.",
    "auth/invalid-email": "Please enter a valid email.",
    "auth/too-many-requests": "Too many attempts. Try again later.",
    "auth/network-request-failed": "Network error. Check your internet.",
    "auth/operation-not-allowed": "Email/password sign-in is not enabled in Firebase Authentication."
  };

  return messages[error.code] || error.message || "Sign-in failed.";
}

// ================================================
// INITIAL WEBSITE SETUP
// ================================================

setText("year", new Date().getFullYear());
setText("today-label", new Date().toLocaleDateString());

showLanding();

console.log("ROBO INVENTOR GPS Tracker loaded successfully.");
