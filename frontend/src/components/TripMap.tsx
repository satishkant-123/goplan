"use client";

import "leaflet/dist/leaflet.css";
import { MapContainer, TileLayer, Marker, Popup } from "react-leaflet";
import L from "leaflet";

const customIcon = L.icon({
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});

interface TripMapProps {
  lat: number;
  lon: number;
  city: string;
  country?: string;
}

export default function TripMap({ lat, lon, city, country }: TripMapProps) {
  return (
    <div className="h-72 w-full overflow-hidden rounded-lg border border-[#D6CFC4] dark:border-[#36312C]">
      <MapContainer
        center={[lat, lon]}
        zoom={11}
        scrollWheelZoom={false}
        className="h-full w-full"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Marker position={[lat, lon]} icon={customIcon}>
          <Popup>
            <span className="font-semibold text-[#111827]">{city}</span>
            {country ? `, ${country}` : ""}
          </Popup>
        </Marker>
      </MapContainer>
    </div>
  );
}