import { useEffect, useState, useRef, useCallback } from "react";
import { Polyline, useMap } from "react-leaflet";
import L from "leaflet";
import disasters from "../../data/disasters";

function createCirclePolygon(lat, lng, radius) {
  // Generate a circular polygon for disaster avoidance.
  const points = 16;
  const coords = [];
  const earthRadius = 6371000;

  for (let i = 0; i < points; i++) {
    const angle = (i * 360) / points;
    const bearing = (angle * Math.PI) / 180;

    const latRad = (lat * Math.PI) / 180;
    const lngRad = (lng * Math.PI) / 180;

    const newLatRad = Math.asin(
      Math.sin(latRad) * Math.cos(radius / earthRadius) +
        Math.cos(latRad) *
          Math.sin(radius / earthRadius) *
          Math.cos(bearing)
    );

    const newLngRad =
      lngRad +
      Math.atan2(
        Math.sin(bearing) *
          Math.sin(radius / earthRadius) *
          Math.cos(latRad),
        Math.cos(radius / earthRadius) -
          Math.sin(latRad) * Math.sin(newLatRad)
      );

    coords.push([
      (newLngRad * 180) / Math.PI,
      (newLatRad * 180) / Math.PI,
    ]);
  }

  coords.push(coords[0]);
  return coords;
}

const ORS_TIMEOUT_MS = 5000;

async function fetchWithTimeout(url, options, timeoutMs) {
  // Abort request if it exceeds the timeout.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    clearTimeout(timer);
    return response;
  } catch (error) {
    clearTimeout(timer);
    throw error;
  }
}

async function tryORS(start, destination) {
  // Fetch a route from ORS while avoiding disaster zones.
  const avoidPolygons = disasters.map((d) => [
    createCirclePolygon(d.latitude, d.longitude, d.radius),
  ]);

  const body = {
    coordinates: [
      [start.lng, start.lat],
      [destination.longitude, destination.latitude],
    ],
  };

  if (avoidPolygons.length > 0) {
    body.options = {
      avoid_polygons: {
        type: "MultiPolygon",
        coordinates: avoidPolygons,
      },
    };
  }

  const response = await fetchWithTimeout(
    "https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson",
    {
      method: "POST",
      headers: {
        authorization: import.meta.env.VITE_ORS_API_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    },
    ORS_TIMEOUT_MS
  );

  if (!response.ok) {
    throw new Error(`ORS responded with status ${response.status}`);
  }

  const data = await response.json();

  if (!data.features || data.features.length === 0) {
    throw new Error("ORS returned no route features");
  }

  const feature = data.features[0];
  const geometry = feature.geometry.coordinates;
  const summary = feature.properties.summary;

  return {
    leafletCoords: geometry.map(([lng, lat]) => [lat, lng]),
    distance: summary.distance,
    duration: summary.duration,
    source: "ors",
  };
}

async function tryOSRM(start, destination) {
  // Fetch a fallback route from the public OSRM service.
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${start.lng},${start.lat};` +
    `${destination.longitude},${destination.latitude}` +
    `?overview=full&geometries=geojson`;

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`OSRM responded with status ${response.status}`);
  }

  const data = await response.json();

  if (!data.routes || data.routes.length === 0) {
    throw new Error("OSRM returned no routes");
  }

  const route = data.routes[0];

  return {
    leafletCoords: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
    distance: route.distance,
    duration: route.duration,
    source: "osrm",
  };
}

function RouteMachine({ start, destination, onRouteFound }) {
  const map = useMap();
  const [routePolyline, setRoutePolyline] = useState([]);
  const [routeSource, setRouteSource] = useState(null);

  // Keep the callback reference stable across renders.
  const onRouteFoundRef = useRef(onRouteFound);
  onRouteFoundRef.current = onRouteFound;

  const fetchRoute = useCallback(async () => {
    // Retrieve the best available route.
    if (!start || !destination) return;

    let result = null;

    try {
      result = await tryORS(start, destination);
    } catch {
      try {
        result = await tryOSRM(start, destination);
      } catch {
        return;
      }
    }

    setRoutePolyline(result.leafletCoords);
    setRouteSource(result.source);

    map.fitBounds(L.latLngBounds(result.leafletCoords), {
      padding: [50, 50],
    });

    onRouteFoundRef.current?.({
      coordinates: result.leafletCoords.map(([latitude, longitude]) => ({
        latitude,
        longitude,
      })),
      distance: result.distance,
      duration: result.duration,
      source: result.source,
    });
  }, [map, start, destination]);

  useEffect(() => {
    fetchRoute();
  }, [fetchRoute]);

  if (routePolyline.length === 0) return null;

  return (
    <Polyline
      positions={routePolyline}
      pathOptions={{
        color: routeSource === "ors" ? "#2563EB" : "#D97706",
        weight: 6,
        opacity: 0.9,
        dashArray: routeSource === "ors" ? null : "12 6",
      }}
    />
  );
}

export default RouteMachine;