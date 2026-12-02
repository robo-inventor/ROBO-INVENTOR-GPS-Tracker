
# ROBO INVENTOR GPS Tracker

A cloud-connected GPS tracking project using:

- NodeMCU ESP8266
- GY-GPS6MV2 GPS module
- Firebase
- GitHub Pages
- Interactive Leaflet map

## Website features

- Parent Sign In
- Admin Sign In
- Live GPS location
- Location history
- Travelled route
- SOS alerts
- Online/offline status
- GPS fix status
- Admin dashboard

## Firebase setup

1. Create a Firebase project.
2. Add a Firebase Web App.
3. Copy the configuration into firebase-config.js.
4. Enable Email/Password Authentication.
5. Create a Firestore database.
6. Publish firestore.rules.

## Admin account

1. Create your admin account in Firebase Authentication.
2. Copy your Firebase User UID.
3. Open Firestore.
4. Create a collection named users.
5. Create a document with the exact UID.
6. Add a string field:

role = admin

Only your account should have the admin role.

## Parent account

1. Create the parent's account in Firebase Authentication.
2. Copy the parent's UID.
3. Create a document in users with that UID.
4. Add a string field:

role = parent

Do not create a public registration form.

## GPS data format

Firestore collection: locations

Each document should contain:

latitude: number
longitude: number
timestamp: Firestore Timestamp
gpsFix: boolean
satellites: number
accuracy: number

Firestore collection: alerts

SOS documents may contain:

latitude: number
longitude: number
timestamp: Firestore Timestamp
message: string

## GitHub Pages

1. Upload all project files to your GitHub repository.
2. Open Settings.
3. Open Pages.
4. Choose Deploy from a branch.
5. Select main.
6. Select /(root).
7. Save.

## Security

Never publish passwords or private service-account keys.

The Firebase web configuration is not a password.
Authentication and Firestore rules protect the data.

GPS updates depend on satellite reception,
Wi-Fi connectivity and cloud availability.

This project is a prototype and is not a
certified emergency-response system.
