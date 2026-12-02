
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

// --------------------------------------------------
// ROBO INVENTOR GPS TRACKER
// --------------------------------------------------

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let selectedRole = "parent";
let loginAttemptRole = null;
let currentUser = null;
let currentUserRole = null;

let unsubscribeLocations = null;
let unsubscribeAlerts = null;

let trackerMap = null;
let currentMarker = null;
let routeLine = null;
let alertMarkers = [];

let latestLocation = null;
let locationHistory = [];

// --------------------------------------------------
// HTML ELEMENT HELPER
// --------------------------------------------------

function el(id) {
  return document.getElementById(id);
}

function show(id) {
  const node = el(id);
  if (node) node.classList.remove("hidden");
}

function hide(id) {
  const node = el(id);
  if (node) node.classList.add("hidden");
}

function setText(id, value) {
  const node = el(id);
  if (node) node.textContent = value;
}

function setStatus(message) {
  setText("loginStatus", message);
}

// --------------------------------------------------
// ROLE SELECTION
// --------------------------------------------------

window.chooseRole = function (role) {
  if (role !== "parent" && role !== "admin") return;

  selectedRole = role;
  loginAttemptRole = role;

  setText(
    "loginTitle",
    role === "admin" ? "Admin Sign In" : "Parent Sign In"
  );

  setStatus("");

  show("loginForm");
};

// --------------------------------------------------
// LOGIN
// --------------------------------------------------

window.loginUser = async function (event) {
  if (event) event.preventDefault();

  const email = el("email")?.value.trim();
  const password = el("password")?.value;

  if (!email || !password) {
    setStatus("Please enter your email and password.");
    return;
  }

  const requestedRole = loginAttemptRole || selectedRole;

  try {
    setStatus("Signing in...");

    const result = await signInWithEmailAndPassword(
      auth,
      email,
      password
    );

    await verifyUserRole(result.user, requestedRole);

  } catch (error) {
    console.error("Login error:", error);

    setStatus(
      friendlyError(error)
    );

    if (auth.currentUser) {
      await signOut(auth);
    }
  }
};

// --------------------------------------------------
// ROLE VERIFICATION
// --------------------------------------------------

async function verifyUserRole(user, expectedRole = null) {
  try {
    const userRef = doc(db, "users", user.uid);
    const userSnap = await getDoc(userRef);

    if (!userSnap.exists()) {
      await signOut(auth);
      throw new Error("No user role is configured for this account.");
    }

    const userData = userSnap.data();
    const role = userData.role;

    if (role !== "admin" && role !== "parent") {
      await signOut(auth);
      throw new Error("Invalid account role.");
    }

    if (expectedRole && role !== expectedRole) {
      await signOut(auth);
      throw new Error(
        `This account is not registered as ${expectedRole}.`
      );
    }

    currentUser = user;
    currentUserRole = role;
    loginAttemptRole = null;

    hide("loginPage");
    show("dashboard");

    setText("userEmail", user.email || "Signed in");
    setText("userRole", role.toUpperCase());

    if (role === "admin") {
      show("adminNavigation");
    } else {
      hide("adminNavigation");
    }

    startTrackerListeners();
    initializeMap();

  } catch (error) {
    console.error("Role verification error:", error);
    throw error;
  }
}

// --------------------------------------------------
// AUTH SESSION
// --------------------------------------------------

onAuthStateChanged(auth, async (user) => {
  if (user) {
    try {
      // Do not assume a new login role on page refresh.
      await verifyUserRole(user, loginAttemptRole);
    } catch (error) {
      console.error("Session verification failed:", error);
      setStatus(error.message);
      show("loginPage");
      hide("dashboard");
    }
  } else {
    currentUser = null;
    currentUserRole = null;
    stopTrackerListeners();

    show("loginPage");
    hide("dashboard");
  }
});

// --------------------------------------------------
// LOGOUT
// --------------------------------------------------

window.logoutUser = async function () {
  try {
    stopTrackerListeners();
    await signOut(auth);
  } catch (error) {
    console.error("Logout error:", error);
    alert("Unable to sign out. Please try again.");
  }
};

// --------------------------------------------------
// FIREBASE LIVE LISTENERS
// --------------------------------------------------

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
    },
    (error) => {
      console.error("Location listener error:", error);
      setText("connectionStatus", "Cloud connection error");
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
      const alerts = [];

      snapshot.forEach((item) => {
        alerts.push({
          id: item.id,
          ...item.data()
        });
      });

      displayAlerts(alerts);
      updateAlertMarkers(alerts);
    },
    (error) => {
      console.error("Alert listener error:", error);
      setText("alertStatus", "Unable to load alerts");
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

// --------------------------------------------------
// TIMESTAMP HELPERS
// --------------------------------------------------

function timestampToDate(value) {
  if (!value) return null;

  if (typeof value.toDate === "function") {
    return value.toDate();
  }

  if (typeof value === "number") {
    return new Date(value);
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

  if (!date || Number.isNaN(date.getTime())) {
    return "Unknown";
  }

  return date.toLocaleString();
}

function isFresh(value) {
  const date = timestampToDate(value);

  if (!date) return false;

  const age = Date.now() - date.getTime();

  return age >= 0 && age <= 30000;
}

// --------------------------------------------------
// DASHBOARD
// --------------------------------------------------

function updateDashboard() {
  if (!latestLocation) {
    setText("connectionStatus", "Waiting for GPS data");
    setText("gpsStatus", "No location received");
    setText("latitude", "--");
    setText("longitude", "--");
    setText("lastUpdate", "--");
    setText("satellites", "--");
    setText("accuracy", "--");
    setText("locationCount", "0");
    setText("gpsFix", "Unknown");
    return;
  }

  const data = latestLocation;
  const fresh = isFresh(data.timestamp);

  setText(
    "connectionStatus",
    fresh ? "Online" : "Offline / No recent update"
  );

  setText(
    "gpsStatus",
    data.gpsFix === true ? "GPS Fix Available" : "GPS Fix Not Confirmed"
  );

  setText("latitude", data.latitude.toFixed(6));
  setText("longitude", data.longitude.toFixed(6));
  setText("lastUpdate", formatDate(data.timestamp));

  setText(
    "satellites",
    data.satellites ?? "--"
  );

  setText(
    "accuracy",
    data.accuracy != null ? `${data.accuracy} m` : "--"
  );

  setText(
    "gpsFix",
    data.gpsFix === true ? "Yes" : "No / Unknown"
  );

  setText("locationCount", String(locationHistory.length));

  setText(
    "deviceStatus",
    fresh ? "Connected" : "No recent cloud update"
  );
}

// --------------------------------------------------
// MAP
// --------------------------------------------------

function initializeMap() {
  const mapElement = el("map");

  if (!mapElement || typeof L === "undefined") {
    console.warn("Map element or Leaflet library not found.");
    return;
  }

  if (trackerMap) {
    setTimeout(() => trackerMap.invalidateSize(), 100);
    return;
  }

  trackerMap = L.map("map").setView([22.9734, 78.6569], 5);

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

  setTimeout(() => trackerMap.invalidateSize(), 200);

  updateMap();
}

function updateMap() {
  if (!trackerMap || !latestLocation) return;

  const data = latestLocation;
  const position = [data.latitude, data.longitude];

  if (!isFresh(data.timestamp) || data.gpsFix !== true) {
    // Do not present an old or unconfirmed point as a live position.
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
  }

  const routePoints = locationHistory
    .filter((point) => point.gpsFix === true)
    .map((point) => [point.latitude, point.longitude])
    .reverse();

  if (routeLine) {
    routeLine.setLatLngs(routePoints);
  }

  if (currentMarker) {
    trackerMap.panTo(position);
  } else if (routePoints.length > 0) {
    trackerMap.fitBounds(routePoints, { padding: [30, 30] });
  }
}

// --------------------------------------------------
// SOS ALERTS
// --------------------------------------------------

function displayAlerts(alerts) {
  const container = el("alertList");
  if (!container) return;

  container.replaceChildren();

  if (alerts.length === 0) {
    const message = document.createElement("p");
    message.textContent = "No alerts received.";
    container.appendChild(message);
    setText("alertStatus", "No active alerts");
    return;
  }

  setText("alertStatus", `${alerts.length} alert(s) received`);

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
  if (!trackerMap) return;

  alertMarkers.forEach((marker) => trackerMap.removeLayer(marker));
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

// --------------------------------------------------
// ADMIN NAVIGATION
// --------------------------------------------------

window.showAdminSection = function (sectionId) {
  if (currentUserRole !== "admin") {
    alert("Admin access required.");
    return;
  }

  const section = el(sectionId);

  if (!section) return;

  document.querySelectorAll(".admin-section").forEach((item) => {
    item.classList.add("hidden");
  });

  section.classList.remove("hidden");
};

// --------------------------------------------------
// MAP CONTROLS
// --------------------------------------------------

window.centerMap = function () {
  if (!trackerMap || !latestLocation) return;

  if (!isFresh(latestLocation.timestamp) || latestLocation.gpsFix !== true) {
    alert("There is no fresh, confirmed GPS fix to center on.");
    return;
  }

  trackerMap.setView(
    [latestLocation.latitude, latestLocation.longitude],
    17
  );
};

window.fitRoute = function () {
  if (!trackerMap || !locationHistory.length) return;

  const points = locationHistory
    .filter((point) => point.gpsFix === true)
    .map((point) => [point.latitude, point.longitude]);

  if (!points.length) {
    alert("No confirmed GPS route points are available.");
    return;
  }

  trackerMap.fitBounds(points, { padding: [30, 30] });
};

// --------------------------------------------------
// ERROR MESSAGES
// --------------------------------------------------

function friendlyError(error) {
  const code = error.code || "";

  const messages = {
    "auth/invalid-credential": "Incorrect email or password.",
    "auth/user-not-found": "Account not found.",
    "auth/wrong-password": "Incorrect password.",
    "auth/invalid-email": "Please enter a valid email.",
    "auth/too-many-requests": "Too many attempts. Try again later.",
    "auth/network-request-failed": "Network error. Check your internet."
  };

  return messages[code] || error.message || "Sign-in failed.";
}

// --------------------------------------------------
// PERIODIC FRESHNESS DISPLAY
// --------------------------------------------------

setInterval(() => {
  if (latestLocation) {
    updateDashboard();
    updateMap();
  }
}, 5000);
