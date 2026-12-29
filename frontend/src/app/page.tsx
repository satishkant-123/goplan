"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { motion, AnimatePresence } from "framer-motion";
import { supabase } from "@/lib/supabase";
import {
  MapPin,
  Calendar,
  Users,
  Wallet,
  CloudRain,
  Sun,
  Moon,
  Snowflake,
  Luggage,
  Clock,
  Navigation,
  ExternalLink,
  Check,
  AlertCircle,
  LogOut,
  Loader2,
  Compass,
  ArrowRight,
  Plane,
  TrainFront,
  Bus,
  Car,
  BedDouble,
  Utensils,
  Ticket,
  History,
  Bookmark,
  BookmarkCheck,
  Download,
  Trash2,
  RotateCcw,
  Mail,
  Lock,
  Eye,
  EyeOff,
  Sparkles,
} from "lucide-react";

const TripMap = dynamic(() => import("@/components/TripMap"), { ssr: false });

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

const LOADING_STEPS = [
  {
    short: "Route",
    title: "Setting up your route",
    detail: "Mapping out your dates, pace, and travel preferences",
  },
  {
    short: "Weather",
    title: "Checking local weather",
    detail: "Reviewing daily forecasts and rain chances for each day",
  },
  {
    short: "Transport",
    title: "Comparing travel options",
    detail: "Estimating fares across flights, trains, buses, and road",
  },
  {
    short: "Budget",
    title: "Balancing your budget",
    detail: "Matching stays, food, and local travel within your limit",
  },
  {
    short: "Itinerary",
    title: "Putting together your schedule",
    detail: "Organizing nearby stops into a practical day-by-day plan",
  },
];

interface Stop {
  time: string;
  place: string;
  activity: string;
  travel_from_prev: string;
  approx_cost_inr?: number;
}

interface DayPlan {
  day_number: number;
  title: string;
  estimated_day_cost_inr?: number;
  cost_breakdown?: {
    stay_inr?: number;
    food_inr?: number;
    local_travel_inr?: number;
    activities_inr?: number;
  };
  stops?: Stop[];
  rain_backup?: string;
}

interface TripResult {
  trip_id: string | null;
  origin: string;
  destination: string;
  start_date?: string;
  days?: number;
  travelers?: number;
  created_at?: string;
  budget_inr?: number;
  total_estimated_cost_inr?: number;
  budget_ok: boolean;
  is_under_budget?: boolean;
  is_international?: boolean;
  estimated_cost_breakdown?: Record<string, number>;
  weather?: {
    city: string;
    country: string;
    coordinates: { lat: number; lon: number };
    daily_forecast?: {
      date: string;
      temp_max_c: number;
      temp_min_c: number;
      rain_probability_pct: number;
    }[];
  };
  packing_list?: string[];
  road_route?: {
    distance_km?: number;
    duration_hours?: number;
    provider?: string;
    road_available?: boolean;
    is_international?: boolean;
    straight_line_km?: number;
    reason?: string;
  };
  transport_links?: Record<string, string>;
  itinerary: {
    trip_title: string;
    summary: string;
    transport_comparison?: {
      mode: string;
      approx_fare_inr?: number;
      duration: string;
      best_for: string;
    }[];
    days: DayPlan[];
  };
  logs?: string[];
}

function isRoadRouteAvailable(trip: TripResult): boolean {
  if (trip.is_international || trip.road_route?.is_international) return false;
  if (trip.road_route?.road_available === false) return false;
  const dist = trip.road_route?.distance_km;
  if (!dist || dist <= 0 || dist > 1500) return false;
  return true;
}

function getTransportIcon(mode: string) {
  const m = mode.toLowerCase();
  if (m.includes("flight") || m.includes("air"))
    return <Plane className="h-4 w-4 text-[#A85232] dark:text-[#D97A57]" />;
  if (m.includes("train") || m.includes("rail"))
    return <TrainFront className="h-4 w-4 text-[#A85232] dark:text-[#D97A57]" />;
  if (m.includes("bus"))
    return <Bus className="h-4 w-4 text-[#A85232] dark:text-[#D97A57]" />;
  return <Car className="h-4 w-4 text-[#A85232] dark:text-[#D97A57]" />;
}

function getWeatherBadge(forecast?: {
  temp_max_c: number;
  temp_min_c: number;
  rain_probability_pct: number;
}) {
  if (!forecast) return null;

  const isRainy = forecast.rain_probability_pct > 50;
  const isCold = forecast.temp_min_c <= 10 || forecast.temp_max_c <= 18;

  if (isRainy) {
    return {
      label: `Rainy · ${forecast.rain_probability_pct}%`,
      temp: `${Math.round(forecast.temp_min_c)}°–${Math.round(forecast.temp_max_c)}°C`,
      icon: (
        <CloudRain className="h-3.5 w-3.5 text-[#3B6B80] dark:text-[#9BC4D4]" />
      ),
      className:
        "bg-[#C6DCE4]/65 text-[#233942] border-[#9FBFCC] dark:bg-[#2F4650]/75 dark:text-[#DCECF2] dark:border-[#496775]",
      isRainy: true,
    };
  }

  if (isCold) {
    return {
      label: "Cold",
      temp: `${Math.round(forecast.temp_min_c)}°–${Math.round(forecast.temp_max_c)}°C`,
      icon: (
        <Snowflake className="h-3.5 w-3.5 text-[#526085] dark:text-[#B4C0DE]" />
      ),
      className:
        "bg-[#DDE2EE]/75 text-[#2E3852] border-[#C2CBD9] dark:bg-[#343B4D]/75 dark:text-[#DDE3F2] dark:border-[#4C566E]",
      isRainy: false,
    };
  }

  return {
    label: "Sunny",
    temp: `${Math.round(forecast.temp_min_c)}°–${Math.round(forecast.temp_max_c)}°C`,
    icon: <Sun className="h-3.5 w-3.5 text-[#A17325] dark:text-[#E5C072]" />,
    className:
      "bg-[#F9EBB8]/85 text-[#4A3B18] border-[#E6D292] dark:bg-[#5E4E25]/65 dark:text-[#F6E8BD] dark:border-[#7B6834]",
    isRainy: false,
  };
}

function getTripKey(trip: TripResult): string {
  return (
    trip.trip_id ||
    `${trip.origin}-${trip.destination}-${trip.start_date ?? ""}-${trip.itinerary?.trip_title ?? ""}`
  );
}

function getDestinationThumbnail(destination: string): string {
  const d = (destination || "").toLowerCase();

  if (
    d.includes("london") ||
    d.includes("england") ||
    d.includes("edinburgh") ||
    /\buk\b/.test(d)
  ) {
    return "/destinations/london.jpg";
  }
  if (
    d.includes("paris") ||
    d.includes("france") ||
    d.includes("lyon") ||
    d.includes("nice")
  ) {
    return "/destinations/paris.jpg";
  }
  if (
    d.includes("tokyo") ||
    d.includes("kyoto") ||
    d.includes("osaka") ||
    d.includes("japan")
  ) {
    return "/destinations/japan.jpg";
  }
  if (d.includes("dubai") || d.includes("abu dhabi") || /\buae\b/.test(d)) {
    return "/destinations/dubai.jpg";
  }
  if (
    d.includes("goa") ||
    d.includes("panaji") ||
    d.includes("baga") ||
    d.includes("calangute") ||
    d.includes("anjuna") ||
    d.includes("gokarna") ||
    d.includes("pondicherry")
  ) {
    return "/destinations/goa.jpg";
  }
  if (
    d.includes("rishikesh") ||
    d.includes("haridwar") ||
    d.includes("dehradun") ||
    d.includes("mussoorie") ||
    d.includes("nainital") ||
    d.includes("uttarakhand")
  ) {
    return "/destinations/rishikesh.jpg";
  }
  if (
    d.includes("dharamshala") ||
    d.includes("mcleod") ||
    d.includes("manali") ||
    d.includes("shimla") ||
    d.includes("kasol") ||
    d.includes("spiti") ||
    d.includes("himachal") ||
    d.includes("leh") ||
    d.includes("ladakh") ||
    d.includes("kashmir") ||
    d.includes("darjeeling") ||
    d.includes("gangtok") ||
    d.includes("sikkim")
  ) {
    return "/destinations/himachal.jpg";
  }
  if (
    d.includes("jaipur") ||
    d.includes("udaipur") ||
    d.includes("jodhpur") ||
    d.includes("jaisalmer") ||
    d.includes("pushkar") ||
    d.includes("rajasthan")
  ) {
    return "/destinations/rajasthan.jpg";
  }
  if (
    d.includes("kerala") ||
    d.includes("munnar") ||
    d.includes("alleppey") ||
    d.includes("kochi") ||
    d.includes("wayanad") ||
    d.includes("varkala") ||
    d.includes("kovalam")
  ) {
    return "/destinations/kerala.jpg";
  }
  if (
    d.includes("bali") ||
    d.includes("singapore") ||
    d.includes("thailand") ||
    d.includes("phuket") ||
    d.includes("krabi") ||
    d.includes("bangkok") ||
    d.includes("vietnam") ||
    d.includes("indonesia") ||
    d.includes("malaysia")
  ) {
    return "/destinations/bali.jpg";
  }

  return "/destinations/default-travel.jpg";
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function downloadItineraryPdf(trip: TripResult, fallbackTravelers: number) {
  const tCount = Math.max(Number(trip.travelers ?? fallbackTravelers) || 1, 1);
  const title =
    trip.itinerary?.trip_title || `${trip.origin} to ${trip.destination}`;
  const totalCost = trip.total_estimated_cost_inr ?? 0;
  const budget = trip.budget_inr ?? 0;
  const daysList = trip.itinerary?.days ?? [];

  const costRows = Object.entries(trip.estimated_cost_breakdown || {})
    .map(([k, v]) => {
      const val = Number(v ?? 0);
      const label = k.replace("_inr", "").replaceAll("_", " ");
      return `
        <tr>
          <td style="text-transform:capitalize;">${escapeHtml(label)}</td>
          <td style="text-align:right;font-weight:600;">₹${val.toLocaleString("en-IN")}</td>
          <td style="text-align:right;color:#6B7280;">₹${Math.round(val / tCount).toLocaleString("en-IN")}/person</td>
        </tr>`;
    })
    .join("");

  const transportRows = (trip.itinerary?.transport_comparison || [])
    .map(
      (opt) => `
        <tr>
          <td style="font-weight:600;">${escapeHtml(opt.mode)}</td>
          <td>${escapeHtml(opt.duration)}</td>
          <td>${escapeHtml(opt.best_for)}</td>
          <td style="text-align:right;font-weight:700;color:#E05A47;">₹${Number(opt.approx_fare_inr ?? 0).toLocaleString("en-IN")}</td>
        </tr>`
    )
    .join("");

  const daysHtml = daysList
    .map((day, dIdx) => {
      const forecast = trip.weather?.daily_forecast?.[dIdx];
      const dayTotal = day.estimated_day_cost_inr ?? 0;
      const cb = day.cost_breakdown;
      const weatherText = forecast
        ? `${Math.round(forecast.temp_min_c)}°–${Math.round(forecast.temp_max_c)}°C · Rain ${forecast.rain_probability_pct}%`
        : "";

      const stopsHtml = (day.stops || [])
        .map((stop, sIdx) => {
          const sCost = stop.approx_cost_inr ?? 0;
          return `
            <div class="stop">
              <div class="stop-num">${sIdx + 1}</div>
              <div class="stop-body">
                <div class="stop-head">
                  <span class="stop-place">${escapeHtml(stop.place)}</span>
                  <span class="stop-cost">${sCost === 0 ? "Free" : `₹${sCost.toLocaleString("en-IN")} <small>(₹${Math.round(sCost / tCount).toLocaleString("en-IN")}/person)</small>`}</span>
                </div>
                <p class="stop-activity">${escapeHtml(stop.activity)}</p>
                <p class="stop-meta">${escapeHtml(stop.time)} &nbsp;•&nbsp; ${escapeHtml(stop.travel_from_prev)}</p>
              </div>
            </div>`;
        })
        .join("");

      return `
        <div class="day-card">
          <div class="day-head">
            <div>
              <div class="day-label">DAY ${day.day_number ?? dIdx + 1}${weatherText ? ` · ${escapeHtml(weatherText)}` : ""}</div>
              <h3>${escapeHtml(day.title)}</h3>
            </div>
            <div class="day-cost">₹${dayTotal.toLocaleString("en-IN")} total<span>₹${Math.round(dayTotal / tCount).toLocaleString("en-IN")}/person</span></div>
          </div>
          ${
            cb
              ? `<div class="chips">
                  <span>Stay: ₹${(cb.stay_inr ?? 0).toLocaleString("en-IN")}</span>
                  <span>Food: ₹${(cb.food_inr ?? 0).toLocaleString("en-IN")}</span>
                  <span>Local Travel: ₹${(cb.local_travel_inr ?? 0).toLocaleString("en-IN")}</span>
                  <span>Activities: ₹${(cb.activities_inr ?? 0).toLocaleString("en-IN")}</span>
                </div>`
              : ""
          }
          <div class="stops">${stopsHtml}</div>
          ${
            forecast && forecast.rain_probability_pct > 50 && day.rain_backup
              ? `<div class="rain-note"><strong>High rain chance (${forecast.rain_probability_pct}%) — Indoor backup:</strong> ${escapeHtml(day.rain_backup)}</div>`
              : ""
          }
        </div>`;
    })
    .join("");

  const packingHtml = (trip.packing_list || [])
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join("");

  const linksHtml = Object.entries(trip.transport_links || {})
    .map(
      ([k, url]) =>
        `<li><strong>${escapeHtml(k.replace("_url", "").replaceAll("_", " "))}:</strong> <a href="${escapeHtml(url)}">${escapeHtml(url)}</a></li>`
    )
    .join("");

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)} — GoPlan Itinerary</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #111827;
      margin: 0;
      padding: 28px;
      background: #fff;
      line-height: 1.45;
      font-size: 13px;
    }
    .brand { color: #E05A47; font-size: 12px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; }
    h1 { font-size: 24px; margin: 6px 0 8px; letter-spacing: -0.02em; }
    .summary { color: #4B5563; margin: 0 0 16px; }
    .meta-bar {
      display: flex; flex-wrap: wrap; gap: 16px;
      padding: 12px 14px; background: #F8F9FA; border: 1px solid #E5E7EB;
      border-radius: 12px; margin-bottom: 18px; font-size: 12px;
    }
    .meta-bar strong { color: #111827; }
    h2 { font-size: 14px; margin: 22px 0 10px; border-bottom: 1px solid #E5E7EB; padding-bottom: 5px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 12px; }
    th, td { padding: 8px 10px; border-bottom: 1px solid #F3F4F6; text-align: left; }
    th { background: #F8F9FA; font-weight: 700; color: #374151; }
    .day-card {
      border: 1px solid #E5E7EB; border-radius: 14px; padding: 14px;
      margin-bottom: 14px; page-break-inside: avoid; break-inside: avoid;
    }
    .day-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; border-bottom: 1px solid #F3F4F6; padding-bottom: 8px; }
    .day-label { font-size: 10px; font-weight: 700; color: #E05A47; text-transform: uppercase; letter-spacing: 0.05em; }
    .day-head h3 { font-size: 15px; margin: 2px 0 0; }
    .day-cost { text-align: right; font-weight: 700; font-size: 13px; white-space: nowrap; }
    .day-cost span { display: block; font-size: 10px; font-weight: 400; color: #6B7280; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0; }
    .chips span { background: #F3F4F6; padding: 3px 8px; border-radius: 999px; font-size: 10px; color: #374151; }
    .stops { margin-top: 8px; }
    .stop { display: flex; gap: 10px; background: #F8F9FA; border-radius: 10px; padding: 9px 10px; margin-bottom: 7px; }
    .stop-num { width: 20px; height: 20px; border-radius: 50%; background: #E05A47; color: #fff; font-size: 11px; font-weight: 700; display: flex; align-items: center; justify-content: center; flex-shrink: 0; margin-top: 1px; }
    .stop-body { flex: 1; }
    .stop-head { display: flex; justify-content: space-between; gap: 8px; }
    .stop-place { font-weight: 700; font-size: 12.5px; }
    .stop-cost { font-weight: 700; color: #E05A47; font-size: 11.5px; white-space: nowrap; }
    .stop-cost small { font-weight: 400; color: #6B7280; }
    .stop-activity { margin: 2px 0 3px; color: #374151; font-size: 11.5px; }
    .stop-meta { margin: 0; color: #6B7280; font-size: 10.5px; }
    .rain-note { margin-top: 8px; background: #F0F9FF; border: 1px solid #BAE6FD; color: #0C4A6E; border-radius: 8px; padding: 7px 10px; font-size: 11px; }
    ul { margin: 6px 0 0; padding-left: 18px; font-size: 12px; color: #374151; }
    li { margin-bottom: 4px; }
    a { color: #E05A47; text-decoration: none; word-break: break-all; }
    @media print {
      body { padding: 14px; }
      @page { margin: 12mm; }
    }
  </style>
</head>
<body>
  <div class="brand">GOPLAN · ${escapeHtml(trip.origin)} → ${escapeHtml(trip.destination)}</div>
  <h1>${escapeHtml(title)}</h1>
  <p class="summary">${escapeHtml(trip.itinerary?.summary || "")}</p>

  <div class="meta-bar">
    <span><strong>Start Date:</strong> ${escapeHtml(trip.start_date || "-")}</span>
    <span><strong>Days:</strong> ${daysList.length || trip.days || "-"}</span>
    <span><strong>Travelers:</strong> ${tCount}</span>
    <span><strong>Budget:</strong> ₹${budget.toLocaleString("en-IN")}</span>
    <span><strong>Estimated Total:</strong> ₹${totalCost.toLocaleString("en-IN")} (₹${Math.round(totalCost / tCount).toLocaleString("en-IN")}/person)</span>
  </div>

  ${
    costRows
      ? `<h2>Cost Breakdown (Group Total · ${tCount} Travelers)</h2>
         <table>
           <thead><tr><th>Category</th><th style="text-align:right;">Group Total</th><th style="text-align:right;">Per Person</th></tr></thead>
           <tbody>${costRows}</tbody>
         </table>`
      : ""
  }

  ${
    transportRows
      ? `<h2>How to Reach — Estimated Fares</h2>
         <table>
           <thead><tr><th>Mode</th><th>Duration</th><th>Best For</th><th style="text-align:right;">Approx Fare</th></tr></thead>
           <tbody>${transportRows}</tbody>
         </table>`
      : ""
  }

  <h2>Daily Itinerary</h2>
  ${daysHtml}

  ${packingHtml ? `<h2>Packing List</h2><ul>${packingHtml}</ul>` : ""}
  ${linksHtml ? `<h2>Booking Links</h2><ul>${linksHtml}</ul>` : ""}
</body>
</html>`;

  const printWindow = window.open("", "_blank", "width=900,height=700");
  if (!printWindow) {
    alert("Popup blocked! Please allow popups for localhost:3000 to save as PDF.");
    return;
  }
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  setTimeout(() => {
    printWindow.print();
  }, 300);
}

// Helper to strip leading zeros while keeping empty string allowed
function cleanNumberInput(val: string): string {
  const digitsOnly = val.replace(/\D/g, "");
  return digitsOnly.replace(/^0+(?=\d)/, "");
}

interface ScrapbookPostcardProps {
  variant: "login" | "signup";
  failedImgs: Record<string, boolean>;
  onImgError: (src: string) => void;
}

const SCRAPBOOK_CALENDAR = [
  { day: "12", label: "Thu", active: false },
  { day: "13", label: "Fri", active: true },
  { day: "14", label: "Sat", active: false },
  { day: "15", label: "Sun", active: false },
  { day: "16", label: "Mon", active: false },
];

const SCRAPBOOK_DESTINATIONS = {
  login: {
    title: "Udaipur escape",
    dates: "12–16 June",
    badge: "5-day trip",
    heroImg: "/images/udaipur-hero.jpg",
    heroAlt: "Lake Pichola palaces and bougainvillea in Udaipur",
    stripImg: "/images/udaipur-strip.jpg",
    stripAlt: "Sunlit heritage lane in old Udaipur",
    heroFallback: "from-[#E8D7C5] via-[#DFC4AA] to-[#C6DCE4]",
    dayLabel: "Day 2 · Friday",
    stops: [
      { time: "09:00 AM", text: "Breakfast by the lake", filled: true },
      { time: "11:00 AM", text: "Explore Old City lanes", filled: false },
      { time: "03:00 PM", text: "Boat ride on Pichola", filled: false },
    ],
    routePath:
      "M 62 204 C 82 146, 134 170, 152 108 C 166 64, 186 80, 198 112 C 212 146, 206 168, 224 182",
    pins: [
      { num: "1", x: 62, y: 204 },
      { num: "2", x: 152, y: 108 },
      { num: "3", x: 224, y: 182 },
    ],
  },
  signup: {
    title: "Kyoto getaway",
    dates: "12–16 June",
    badge: "5-day trip",
    heroImg: "/images/kyoto-hero.jpg",
    heroAlt: "Yasaka Pagoda framed by cherry blossoms in Kyoto",
    stripImg: "/images/kyoto-strip.jpg",
    stripAlt: "Kiyomizu-dera temple terrace with autumn foliage",
    heroFallback: "from-[#EFE0D6] via-[#E8C1AE] to-[#D6DCE0]",
    dayLabel: "Day 2 · Friday",
    stops: [
      { time: "09:00 AM", text: "Matcha at a teahouse", filled: true },
      { time: "11:00 AM", text: "Visit Kiyomizu-dera", filled: false },
      { time: "03:00 PM", text: "Stroll Gion district", filled: false },
    ],
    routePath:
      "M 74 224 C 98 166, 128 178, 158 114 C 172 82, 184 96, 194 128 C 204 156, 212 162, 226 154",
    pins: [
      { num: "1", x: 74, y: 224 },
      { num: "2", x: 158, y: 114 },
      { num: "3", x: 226, y: 154 },
    ],
  },
} as const;

function ScrapbookPostcard({
  variant,
  failedImgs,
  onImgError,
}: ScrapbookPostcardProps) {
  const data = SCRAPBOOK_DESTINATIONS[variant];
  const isLogin = variant === "login";

  return (
    <motion.div
      whileHover={{ y: -3 }}
      transition={{ type: "spring", stiffness: 280, damping: 26 }}
      className={`group relative mx-auto w-full ${
        isLogin ? "lg:rotate-[0.25deg]" : "lg:-rotate-[0.25deg]"
      } transition-transform duration-300 hover:rotate-0`}
    >
      {/* Decorative torn-edge pastel washi-tape strips */}
      {isLogin ? (
        <>
          {/* Top-left butter yellow tape */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-3.5 left-6 z-0 h-8 w-28 -rotate-[1.5deg] bg-[#F6E5A6]/90 shadow-sm dark:bg-[#6E5C2E]/70"
            style={{
              clipPath:
                "polygon(2% 6%, 98% 0%, 100% 35%, 97% 68%, 99% 96%, 4% 100%, 0% 62%, 3% 28%)",
            }}
          />
          {/* Top dusty blue tape */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-3 left-[36%] z-0 h-8 w-36 rotate-[2deg] bg-[#C6DCE4]/90 shadow-sm dark:bg-[#3A5560]/70"
            style={{
              clipPath:
                "polygon(0% 18%, 12% 4%, 28% 14%, 46% 0%, 66% 12%, 84% 3%, 100% 18%, 98% 92%, 2% 96%)",
            }}
          />
          {/* Right edge tilted butter yellow strip */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-4 top-12 z-0 hidden h-52 w-8 rotate-[6deg] bg-[#F6E5A6]/85 shadow-sm dark:bg-[#6E5C2E]/60 sm:block"
            style={{
              clipPath:
                "polygon(8% 0%, 96% 2%, 100% 98%, 4% 96%, 0% 65%, 7% 32%)",
            }}
          />
        </>
      ) : (
        <>
          {/* Left edge soft peach/clay tape */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -left-3.5 top-14 z-0 hidden h-52 w-8 -rotate-[5deg] bg-[#E8C1AE]/85 shadow-sm dark:bg-[#6E493A]/65 sm:block"
            style={{
              clipPath:
                "polygon(0% 2%, 94% 0%, 100% 42%, 92% 76%, 98% 100%, 6% 97%, 2% 52%)",
            }}
          />
          {/* Top-right dusty blue tape */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-3.5 right-10 z-0 h-8 w-36 rotate-[2deg] bg-[#C6DCE4]/90 shadow-sm dark:bg-[#3A5560]/70"
            style={{
              clipPath:
                "polygon(1% 20%, 16% 2%, 34% 12%, 52% 0%, 72% 10%, 90% 4%, 100% 22%, 97% 95%, 3% 98%)",
            }}
          />
          {/* Bottom-right subtle butter tape */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-3 right-8 z-0 h-6 w-24 rotate-[1.5deg] bg-[#F6E5A6]/80 shadow-sm dark:bg-[#6E5C2E]/55"
            style={{
              clipPath:
                "polygon(3% 8%, 97% 0%, 100% 90%, 94% 100%, 0% 92%, 2% 45%)",
            }}
          />
        </>
      )}

      {/* Main framed paper postcard */}
      <div className="relative z-10 overflow-hidden rounded-[6px] border border-[#2A2520]/65 bg-[#FDFBF7] p-3 shadow-[0_18px_42px_-22px_rgba(31,27,24,0.28)] dark:border-[#4A433C] dark:bg-[#201D1A] dark:shadow-[0_22px_50px_-20px_rgba(0,0,0,0.75)] sm:p-4">
        <div className="grid gap-4 md:grid-cols-12 md:gap-4">
          {/* Tall editorial destination photo */}
          <div
            className={`relative h-60 overflow-hidden rounded-[2px] bg-gradient-to-br ${data.heroFallback} dark:from-[#2C2722] dark:via-[#362E28] dark:to-[#242B2E] md:col-span-5 md:h-auto md:min-h-[340px] lg:col-span-4`}
          >
            {!failedImgs[data.heroImg] && (
              <img
                src={data.heroImg}
                alt={data.heroAlt}
                onError={() => onImgError(data.heroImg)}
                className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.025]"
              />
            )}
          </div>

          {/* Right itinerary column */}
          <div className="flex flex-col justify-between gap-3.5 md:col-span-7 lg:col-span-8">
            {/* Header row: Destination title + 5-day calendar strip */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="relative inline-block text-2xl font-extrabold tracking-[-0.03em] text-[#1F1B18] dark:text-[#F5F0E8] sm:text-[1.75rem]">
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0.5 -z-10 h-2.5 -rotate-[0.6deg] rounded-[2px] bg-[#F6E5A6]/85 dark:bg-[#6E5B29]/60"
                  />
                  {data.title}
                </h3>
                <div className="mt-1.5 flex items-center gap-2 text-xs">
                  <span className="font-medium text-[#5C534B] dark:text-[#C2B8AC]">
                    {data.dates}
                  </span>
                  <span className="rounded-full bg-[#C6DCE4] px-2.5 py-0.5 text-[11px] font-semibold text-[#233942] dark:bg-[#35525E] dark:text-[#DCECF2]">
                    {data.badge}
                  </span>
                </div>
              </div>

              {/* Mini 5-day calendar strip */}
              <div className="flex overflow-hidden rounded-[4px] border border-[#D6CFC4] bg-white/80 dark:border-[#3A342E] dark:bg-[#191614]">
                {SCRAPBOOK_CALENDAR.map((d, idx) => (
                  <div
                    key={d.day}
                    className={`flex min-w-[36px] flex-col items-center justify-center px-1.5 py-1.5 text-center ${
                      idx !== 0
                        ? "border-l border-[#E6DFD5] dark:border-[#2E2924]"
                        : ""
                    } ${
                      d.active
                        ? "bg-[#F9EBB8] text-[#1F1B18] dark:bg-[#5E4E25] dark:text-[#FAF2D6]"
                        : "text-[#5C534B] dark:text-[#B5ABA0]"
                    }`}
                  >
                    <span className="text-[11px] font-bold leading-none">
                      {d.day}
                    </span>
                    <span className="mt-0.5 text-[9px] font-medium leading-none opacity-80">
                      {d.label}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Bottom split: Day 2 Timeline + Stylized Map */}
            <div className="grid flex-1 gap-3.5 sm:grid-cols-12">
              {/* Day 2 Timeline */}
              <div className="flex flex-col overflow-hidden rounded-[4px] border border-[#E2DAD0] bg-white/75 dark:border-[#36312C] dark:bg-[#181614] sm:col-span-7">
                <div className="bg-[#F9EBB8] px-3 py-1.5 text-xs font-bold tracking-tight text-[#1F1B18] dark:bg-[#5E4E25] dark:text-[#FAF2D6]">
                  {data.dayLabel}
                </div>

                <div className="relative flex flex-1 flex-col justify-between gap-2.5 p-3">
                  {/* Vertical connecting hairline */}
                  <span
                    aria-hidden="true"
                    className="absolute bottom-5 left-[18px] top-5 w-px bg-[#C9B9A6] dark:bg-[#4A423A]"
                  />

                  {/* Stop 1 */}
                  <div className="relative flex items-center gap-2.5">
                    <span className="z-10 h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] border-[#A85232] bg-[#A85232] dark:border-[#C4623E] dark:bg-[#C4623E]" />
                    <p className="text-[11.5px] leading-snug text-[#1F1B18] dark:text-[#F0EAE0]">
                      <span className="font-bold">{data.stops[0].time}</span>
                      <span className="mx-1 text-[#8C8177]">·</span>
                      <span className="text-[#453E38] dark:text-[#CFC5B9]">
                        {data.stops[0].text}
                      </span>
                    </p>
                  </div>

                  {/* Stop 2 + inline strip photo */}
                  <div className="space-y-2">
                    <div className="relative flex items-center gap-2.5">
                      <span className="z-10 h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] border-[#A85232] bg-[#FDFBF7] dark:border-[#C4623E] dark:bg-[#181614]" />
                      <p className="text-[11.5px] leading-snug text-[#1F1B18] dark:text-[#F0EAE0]">
                        <span className="font-bold">{data.stops[1].time}</span>
                        <span className="mx-1 text-[#8C8177]">·</span>
                        <span className="text-[#453E38] dark:text-[#CFC5B9]">
                          {data.stops[1].text}
                        </span>
                      </p>
                    </div>

                    <div
                      className={`ml-5 h-20 overflow-hidden rounded-[2px] border border-[#E6DFD5] bg-gradient-to-r ${data.heroFallback} dark:border-[#36312C]`}
                    >
                      {!failedImgs[data.stripImg] && (
                        <img
                          src={data.stripImg}
                          alt={data.stripAlt}
                          onError={() => onImgError(data.stripImg)}
                          className="h-full w-full object-cover"
                        />
                      )}
                    </div>
                  </div>

                  {/* Stop 3 */}
                  <div className="relative flex items-center gap-2.5">
                    <span className="z-10 h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] border-[#A85232] bg-[#FDFBF7] dark:border-[#C4623E] dark:bg-[#181614]" />
                    <p className="text-[11.5px] leading-snug text-[#1F1B18] dark:text-[#F0EAE0]">
                      <span className="font-bold">{data.stops[2].time}</span>
                      <span className="mx-1 text-[#8C8177]">·</span>
                      <span className="text-[#453E38] dark:text-[#CFC5B9]">
                        {data.stops[2].text}
                      </span>
                    </p>
                  </div>
                </div>
              </div>

              {/* Stylized SVG Route Map Preview */}
              <div className="relative min-h-[190px] overflow-hidden rounded-[4px] border border-[#E2DAD0] bg-[#EFE9DD] dark:border-[#36312C] dark:bg-[#23201D] sm:col-span-5">
                <svg
                  viewBox="0 0 280 280"
                  className="h-full w-full"
                  preserveAspectRatio="xMidYMid slice"
                >
                  {/* Soft pale park patches */}
                  <path
                    d="M 10 38 L 95 22 L 118 86 L 26 112 Z"
                    className="fill-[#DCE4D2] dark:fill-[#2C3328]"
                  />
                  <path
                    d="M 145 14 L 245 36 L 230 98 L 138 78 Z"
                    className="fill-[#E4E6D6] dark:fill-[#2E3229]"
                  />
                  <path
                    d="M 18 175 L 92 162 L 106 238 L 28 248 Z"
                    className="fill-[#DCE4D2] dark:fill-[#2C3328]"
                  />

                  {/* Subtle lake / river corner */}
                  {isLogin ? (
                    <path
                      d="M 176 280 C 198 228, 232 204, 280 184 L 280 280 Z"
                      className="fill-[#C6DCE4] dark:fill-[#2C424B]"
                    />
                  ) : (
                    <path
                      d="M 48 0 C 66 78, 34 150, 74 280 L 96 280 C 56 150, 88 78, 70 0 Z"
                      className="fill-[#C6DCE4] dark:fill-[#2C424B]"
                    />
                  )}

                  {/* Minimal street grid */}
                  <g
                    className="stroke-[#FAF6F0] dark:stroke-[#322D28]"
                    strokeWidth="4"
                    fill="none"
                  >
                    <path d="M 0 65 L 280 42" />
                    <path d="M 0 132 L 280 112" />
                    <path d="M 0 198 L 280 176" />
                    <path d="M 66 0 L 82 280" />
                    <path d="M 142 0 L 128 280" />
                    <path d="M 212 0 L 228 280" />
                  </g>
                  <g
                    className="stroke-[#FAF6F0]/80 dark:stroke-[#2D2824]"
                    strokeWidth="2"
                    fill="none"
                  >
                    <path d="M 0 98 L 280 86" />
                    <path d="M 0 162 L 280 150" />
                    <path d="M 104 0 L 106 280" />
                    <path d="M 180 0 L 176 280" />
                  </g>

                  {/* Animated dashed terracotta route line */}
                  <motion.path
                    key={`route-${variant}`}
                    d={data.routePath}
                    fill="none"
                    className="stroke-[#A85232] dark:stroke-[#D97450]"
                    strokeWidth="2.4"
                    strokeDasharray="5 5"
                    strokeLinecap="round"
                    initial={{ pathLength: 0, opacity: 0.4 }}
                    animate={{ pathLength: 1, opacity: 1 }}
                    transition={{ duration: 1.4, ease: "easeInOut", delay: 0.2 }}
                  />

                  {/* Numbered terracotta pins */}
                  {data.pins.map((pin, i) => (
                    <motion.g
                      key={pin.num}
                      transform={`translate(${pin.x}, ${pin.y})`}
                      initial={{ scale: 0, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{
                        delay: 0.25 + i * 0.35,
                        type: "spring",
                        stiffness: 380,
                        damping: 22,
                      }}
                    >
                      <circle
                        cx="0"
                        cy="-12"
                        r="11"
                        className="fill-[#A85232] stroke-[#FDFBF7] dark:fill-[#C4623E] dark:stroke-[#201D1A]"
                        strokeWidth="2"
                      />
                      <path
                        d="M -5 -4 L 0 2 L 5 -4 Z"
                        className="fill-[#A85232] dark:fill-[#C4623E]"
                      />
                      <text
                        x="0"
                        y="-8"
                        textAnchor="middle"
                        fill="#FFFFFF"
                        fontSize="11"
                        fontWeight="700"
                      >
                        {pin.num}
                      </text>
                    </motion.g>
                  ))}
                </svg>

                {/* Decorative corner sticker */}
                {isLogin ? (
                  <div
                    aria-hidden="true"
                    className="absolute bottom-2 right-2 flex h-11 w-11 rotate-[6deg] items-center justify-center rounded-[3px] border border-[#2A5380]/25 bg-[#FAF6F0]/95 shadow-sm dark:border-[#7BA6C9]/30 dark:bg-[#1E2429]/95"
                  >
                    <svg
                      viewBox="0 0 36 36"
                      className="h-8 w-8 text-[#366494] dark:text-[#86B3D9]"
                      fill="currentColor"
                    >
                      <circle cx="18" cy="18" r="2.6" />
                      {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
                        <path
                          key={deg}
                          d="M18 4 C21 9, 21 12, 18 15 C15 12, 15 9, 18 4 Z"
                          transform={`rotate(${deg} 18 18)`}
                          opacity={deg % 90 === 0 ? "0.95" : "0.65"}
                        />
                      ))}
                    </svg>
                  </div>
                ) : (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -bottom-1 -right-1 flex h-14 w-14 -rotate-[12deg] items-center justify-center drop-shadow-sm"
                  >
                    <svg
                      viewBox="0 0 64 64"
                      className="h-12 w-12 text-[#B84A2C] dark:text-[#D96949]"
                      fill="currentColor"
                    >
                      <path d="M32 6 L36 22 L49 16 L43 29 L58 32 L43 38 L47 48 L36 43 L34 55 L32 45 L30 55 L28 43 L17 48 L21 38 L6 32 L21 29 L15 16 L28 22 Z" />
                      <path
                        d="M32 44 L32 60"
                        stroke="#7A311D"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                      />
                    </svg>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

export default function Home() {
  const [darkMode, setDarkMode] = useState(false);

  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [failedImgs, setFailedImgs] = useState<Record<string, boolean>>({});

  // String state for numeric fields prevents stuck leading "0"
  const [origin, setOrigin] = useState("Delhi");
  const [destination, setDestination] = useState("Dharamshala");
  const [startDate, setStartDate] = useState("2027-03-05");
  const [days, setDays] = useState("4");
  const [budget, setBudget] = useState("25000");
  const [travelers, setTravelers] = useState("2");
  const [style, setStyle] = useState("budget");
  const [interests, setInterests] = useState("mountains, cafes");

  const [loading, setLoading] = useState(false);
  const [activeStep, setActiveStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TripResult | null>(null);

  const [history, setHistory] = useState<TripResult[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const storageKey = userEmail ? `goplan-saved-${userEmail}` : null;

  const readLocalSaved = (emailAddr: string | null): TripResult[] => {
    if (!emailAddr) return [];
    try {
      const raw = localStorage.getItem(`goplan-saved-${emailAddr}`);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  };

  const mergeTrips = (primary: TripResult[], secondary: TripResult[]) => {
    const map = new Map<string, TripResult>();
    for (const item of [...primary, ...secondary]) {
      const key = getTripKey(item);
      if (!map.has(key)) map.set(key, item);
    }
    return Array.from(map.values());
  };

  useEffect(() => {
    const saved = localStorage.getItem("goplan-theme");
    if (saved === "dark") {
      setDarkMode(true);
      document.documentElement.classList.add("dark");
    }
  }, []);

  const toggleDarkMode = () => {
    setDarkMode((prev) => {
      const next = !prev;
      if (next) {
        document.documentElement.classList.add("dark");
        localStorage.setItem("goplan-theme", "dark");
      } else {
        document.documentElement.classList.remove("dark");
        localStorage.setItem("goplan-theme", "light");
      }
      return next;
    });
  };

  const fetchHistory = async (accessToken: string, emailAddr: string | null) => {
    setHistoryLoading(true);
    const localTrips = readLocalSaved(emailAddr);
    try {
      const res = await fetch(`${API_URL}/api/trips/history`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (res.ok) {
        const data = await res.json();
        const remoteTrips: TripResult[] = data.trips || [];
        setHistory(mergeTrips(localTrips, remoteTrips));
      } else {
        setHistory(localTrips);
      }
    } catch (err) {
      console.error("History fetch error:", err);
      setHistory(localTrips);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) {
        const em = data.session.user.email ?? null;
        setToken(data.session.access_token);
        setUserEmail(em);
        fetchHistory(data.session.access_token, em);
      }
    });
  }, []);

  useEffect(() => {
    if (!loading) {
      setActiveStep(0);
      return;
    }
    const timer = setInterval(() => {
      setActiveStep((prev) =>
        prev < LOADING_STEPS.length - 1 ? prev + 1 : prev
      );
    }, 2400);
    return () => clearInterval(timer);
  }, [loading]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthMessage(null);
    setAuthLoading(true);

    try {
      if (authMode === "login") {
        const { data, error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (error) {
          setAuthError(error.message);
          return;
        }
        const em = data.user.email ?? null;
        setToken(data.session.access_token);
        setUserEmail(em);
        fetchHistory(data.session.access_token, em);
      } else {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
        });
        if (error) {
          setAuthError(error.message);
          return;
        }
        if (data.session) {
          const em = data.user?.email ?? null;
          setToken(data.session.access_token);
          setUserEmail(em);
          fetchHistory(data.session.access_token, em);
        } else {
          setAuthMessage(
            "Account created! Check your email to confirm, then sign in."
          );
          setAuthMode("login");
        }
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    setToken(null);
    setUserEmail(null);
    setResult(null);
    setHistory([]);
  };

  const handleReset = () => {
    setOrigin("");
    setDestination("");
    setStartDate("");
    setDays("");
    setBudget("");
    setTravelers("");
    setStyle("budget");
    setInterests("");
    setError(null);
    setResult(null);
    setLoading(false);
  };

  const handleSaveTrip = (trip: TripResult) => {
    const normalized: TripResult = {
      ...trip,
      trip_id: trip.trip_id || `local-${Date.now()}`,
      start_date: trip.start_date || startDate,
      days: trip.days || (trip.itinerary?.days ?? []).length || Number(days || 1),
      travelers: trip.travelers || Number(travelers || 1),
      created_at: trip.created_at || new Date().toISOString(),
    };

    const key = getTripKey(normalized);
    const updated = mergeTrips([normalized], history);
    setHistory(updated);
    setResult(normalized);

    if (storageKey) {
      const localExisting = readLocalSaved(userEmail);
      const localUpdated = mergeTrips([normalized], localExisting);
      try {
        localStorage.setItem(storageKey, JSON.stringify(localUpdated));
      } catch (e) {
        console.error("Failed to save trip locally:", e);
      }
    }

    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
    return key;
  };

  const handleDeleteTrip = async (trip: TripResult) => {
    const key = getTripKey(trip);

    const remaining = history.filter((h) => getTripKey(h) !== key);
    setHistory(remaining);
    if (result && getTripKey(result) === key) {
      setResult(null);
    }

    if (storageKey) {
      const localExisting = readLocalSaved(userEmail);
      const localRemaining = localExisting.filter((h) => getTripKey(h) !== key);
      try {
        localStorage.setItem(storageKey, JSON.stringify(localRemaining));
      } catch (e) {
        console.error("Failed to update localStorage:", e);
      }
    }

    if (token && trip.trip_id && !trip.trip_id.startsWith("local-")) {
      try {
        await fetch(`${API_URL}/api/trips/${trip.trip_id}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch (err) {
        console.error("Backend delete error:", err);
      }
    }
  };

  const handleOpenSavedTrip = (item: TripResult) => {
    setError(null);
    setLoading(false);
    setResult({ ...item });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;

    const parsedDays = Math.max(Number(days) || 1, 1);
    const parsedBudget = Math.max(Number(budget) || 0, 1000);
    const parsedTravelers = Math.max(Number(travelers) || 1, 1);

    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch(`${API_URL}/api/trips/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          origin: origin.trim(),
          destination: destination.trim(),
          start_date: startDate,
          days: parsedDays,
          budget_inr: parsedBudget,
          travelers: parsedTravelers,
          style,
          interests: interests
            .split(",")
            .map((i) => i.trim())
            .filter(Boolean),
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || `Request failed (${res.status})`);
      }

      const data: TripResult = await res.json();
      setResult({
        ...data,
        start_date: startDate,
        days: parsedDays,
        travelers: parsedTravelers,
      });
      fetchHistory(token, userEmail);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setLoading(false);
    }
  };

  const progressPct = ((activeStep + 1) / LOADING_STEPS.length) * 100;
  const travelerCount = Math.max(
    Number(result?.travelers ?? travelers) || 1,
    1
  );
  const isCurrentTripSaved = result
    ? history.some((h) => getTripKey(h) === getTripKey(result))
    : false;

  return (
    <main className="min-h-screen bg-[#FAF6F0] text-[#1F1B18] transition-colors duration-200 selection:bg-[#F6E5A6] dark:bg-[#161412] dark:text-[#F5F0E8] dark:selection:bg-[#5E4E25]">
      {/* Warm Paper Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-[#E5DDD0] bg-[#FAF6F0]/90 backdrop-blur-md transition-colors duration-200 dark:border-[#36312C] dark:bg-[#161412]/90">
        <div
          className={`mx-auto flex items-center justify-between py-3.5 ${
            token ? "max-w-[1360px] px-5 lg:px-8" : "max-w-6xl px-5"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#A85232] text-white shadow-sm dark:bg-[#C4623E]">
              <Compass className="h-4 w-4" />
            </div>
            <span className="text-lg font-extrabold tracking-tight text-[#1F1B18] dark:text-[#F5F0E8]">
              goplan
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={toggleDarkMode}
              aria-label="Toggle dark mode"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#D6CFC4] bg-white/80 text-[#5C534B] transition hover:border-[#A85232]/50 hover:text-[#1F1B18] dark:border-[#36312C] dark:bg-[#201D1A] dark:text-[#D9CFC2] dark:hover:border-[#C4623E]/60"
            >
              {darkMode ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            {userEmail && (
              <>
                <span className="hidden text-xs font-medium text-[#5C534B] dark:text-[#B5ABA0] sm:inline">
                  {userEmail}
                </span>
                <button
                  onClick={handleLogout}
                  className="flex items-center gap-1.5 rounded-lg border border-[#D6CFC4] bg-white/80 px-3.5 py-1.5 text-xs font-medium text-[#1F1B18] transition hover:border-[#A85232]/50 hover:text-[#A85232] dark:border-[#36312C] dark:bg-[#201D1A] dark:text-[#F5F0E8] dark:hover:border-[#C4623E]/60 dark:hover:text-[#E28A68]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <div
        className={`mx-auto ${
          token
            ? "max-w-[1360px] px-5 py-6 lg:px-8 lg:pb-0 lg:pt-6"
            : "max-w-6xl px-5 py-8"
        }`}
      >
        {!token ? (
          <div className="relative">
            {/* Warm cream paper background (cohesive warm charcoal in dark mode) */}
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-0 z-0 bg-[#FAF6F0] transition-colors duration-300 dark:bg-[#161412]"
            >
              {/* Whisper-subtle paper grain texture */}
              <div
                className="absolute inset-0 opacity-[0.35] dark:opacity-[0.18]"
                style={{
                  backgroundImage:
                    "radial-gradient(rgba(92, 83, 75, 0.14) 0.75px, transparent 0.75px)",
                  backgroundSize: "18px 18px",
                }}
              />
              {/* Soft warm vignette */}
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_15%_10%,rgba(246,229,166,0.22),transparent_45%),radial-gradient(circle_at_88%_90%,rgba(198,220,228,0.22),transparent_45%)] dark:bg-[radial-gradient(circle_at_15%_10%,rgba(196,98,62,0.08),transparent_45%),radial-gradient(circle_at_88%_90%,rgba(53,82,94,0.14),transparent_45%)]" />
            </div>

            <div className="relative z-10 mx-auto flex min-h-[calc(100vh-8.5rem)] max-w-6xl items-center py-6 lg:py-10">
              <AnimatePresence mode="wait">
                <motion.div
                  key={authMode}
                  initial={{
                    opacity: 0,
                    x: authMode === "login" ? -16 : 16,
                  }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{
                    opacity: 0,
                    x: authMode === "login" ? 16 : -16,
                  }}
                  transition={{ duration: 0.3, ease: "easeOut" }}
                  className="grid w-full items-center gap-10 lg:grid-cols-12 lg:gap-12"
                >
                  {/* Form column: Left on login, Right on signup */}
                  <div
                    className={`w-full max-w-sm lg:col-span-4 lg:max-w-none ${
                      authMode === "login"
                        ? "mx-auto lg:order-1"
                        : "mx-auto lg:order-2"
                    }`}
                  >
                    <h1 className="text-[2.15rem] font-extrabold leading-[1.08] tracking-[-0.03em] text-[#1F1B18] dark:text-[#F5F0E8] sm:text-[2.45rem]">
                      {authMode === "login" ? (
                        <>
                          Ready for your
                          <br />
                          <span className="relative inline-block">
                            <span
                              aria-hidden="true"
                              className="absolute -inset-x-1 bottom-1 -z-10 h-3 -rotate-[0.8deg] rounded-[2px] bg-[#F6E5A6] dark:bg-[#6E5B29]/65"
                            />
                            next trip?
                          </span>
                        </>
                      ) : (
                        <>
                          Less planning.
                          <br />
                          <span className="relative inline-block">
                            <span
                              aria-hidden="true"
                              className="absolute -inset-x-1 bottom-1 -z-10 h-3 -rotate-[0.8deg] rounded-[2px] bg-[#F6E5A6] dark:bg-[#6E5B29]/65"
                            />
                            More going.
                          </span>
                        </>
                      )}
                    </h1>

                    <p className="mt-3 text-sm text-[#5C534B] dark:text-[#BDB2A6]">
                      {authMode === "login"
                        ? "Sign in to your GoPlan account."
                        : "Your next adventure starts here."}
                    </p>

                    <form onSubmit={handleAuthSubmit} className="mt-6 space-y-3.5">
                      <div>
                        <label htmlFor="auth-email" className="sr-only">
                          Email address
                        </label>
                        <div className="relative">
                          <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7A7066] dark:text-[#9A8F83]" />
                          <input
                            id="auth-email"
                            type="email"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="Email address"
                            className="w-full rounded-[6px] border border-[#D6CFC4] bg-white/85 py-2.5 pl-10 pr-3.5 text-sm text-[#1F1B18] placeholder:text-[#8C8177] transition focus:border-[#A85232] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#A85232]/15 dark:border-[#36312C] dark:bg-[#201D1A] dark:text-[#F5F0E8] dark:placeholder:text-[#7D7368] dark:focus:border-[#C4623E] dark:focus:ring-[#C4623E]/20"
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="auth-password" className="sr-only">
                          Password
                        </label>
                        <div className="relative">
                          <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7A7066] dark:text-[#9A8F83]" />
                          <input
                            id="auth-password"
                            type={showPassword ? "text" : "password"}
                            required
                            minLength={6}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder={
                              authMode === "signup"
                                ? "Password (min 6 chars)"
                                : "Password"
                            }
                            className="w-full rounded-[6px] border border-[#D6CFC4] bg-white/85 py-2.5 pl-10 pr-10 text-sm text-[#1F1B18] placeholder:text-[#8C8177] transition focus:border-[#A85232] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#A85232]/15 dark:border-[#36312C] dark:bg-[#201D1A] dark:text-[#F5F0E8] dark:placeholder:text-[#7D7368] dark:focus:border-[#C4623E] dark:focus:ring-[#C4623E]/20"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((prev) => !prev)}
                            aria-label={
                              showPassword ? "Hide password" : "Show password"
                            }
                            className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#7A7066] transition hover:text-[#1F1B18] dark:text-[#9A8F83] dark:hover:text-[#F5F0E8]"
                          >
                            {showPassword ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      {authError && (
                        <div className="flex items-start gap-2 rounded-[6px] border border-red-300/80 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/45 dark:text-red-300">
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>{authError}</span>
                        </div>
                      )}
                      {authMessage && (
                        <div className="flex items-start gap-2 rounded-[6px] border border-[#6E7F6B]/35 bg-[#EEF3EC] px-3 py-2 text-xs font-medium text-[#3F513B] dark:border-[#6E7F6B]/40 dark:bg-[#242D22] dark:text-[#C5D4BF]">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>{authMessage}</span>
                        </div>
                      )}

                      <motion.button
                        type="submit"
                        disabled={authLoading}
                        whileHover={{ y: -1 }}
                        whileTap={{ y: 0 }}
                        className="mt-1 flex w-full items-center justify-center gap-2 rounded-[6px] bg-[#A85232] py-2.5 text-sm font-semibold text-white shadow-[0_8px_20px_-10px_rgba(168,82,50,0.65)] transition-colors hover:bg-[#8E4327] disabled:opacity-60 dark:bg-[#C4623E] dark:hover:bg-[#AE5333]"
                      >
                        {authLoading ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : authMode === "login" ? (
                          "Sign in"
                        ) : (
                          "Create account"
                        )}
                      </motion.button>
                    </form>

                    <p className="mt-5 text-center text-xs text-[#5C534B] dark:text-[#BDB2A6]">
                      {authMode === "login" ? (
                        <>
                          Don&apos;t have an account?{" "}
                          <button
                            type="button"
                            onClick={() => {
                              setAuthMode("signup");
                              setAuthError(null);
                              setAuthMessage(null);
                            }}
                            className="font-semibold text-[#A85232] underline decoration-[#A85232]/50 underline-offset-2 transition hover:text-[#8E4327] dark:text-[#D97A57] dark:decoration-[#D97A57]/50 dark:hover:text-[#EA9272]"
                          >
                            Create account
                          </button>
                        </>
                      ) : (
                        <>
                          Already have an account?{" "}
                          <button
                            type="button"
                            onClick={() => {
                              setAuthMode("login");
                              setAuthError(null);
                              setAuthMessage(null);
                            }}
                            className="font-semibold text-[#A85232] underline decoration-[#A85232]/50 underline-offset-2 transition hover:text-[#8E4327] dark:text-[#D97A57] dark:decoration-[#D97A57]/50 dark:hover:text-[#EA9272]"
                          >
                            Sign in
                          </button>
                        </>
                      )}
                    </p>
                  </div>

                  {/* Scrapbook postcard column: Right on login, Left on signup */}
                  <div
                    className={`lg:col-span-8 ${
                      authMode === "login" ? "lg:order-2" : "lg:order-1"
                    }`}
                  >
                    <ScrapbookPostcard
                      variant={authMode}
                      failedImgs={failedImgs}
                      onImgError={(src) =>
                        setFailedImgs((prev) => ({ ...prev, [src]: true }))
                      }
                    />
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        ) : (
          <div className="relative">
            {/* Subtle warm paper atmosphere + topographic contour lines */}
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#FAF6F0] transition-colors duration-200 dark:bg-[#161412]"
            >
              <svg
                className="h-full w-full text-[#7C7267]/[0.13] dark:text-[#CFC5B8]/[0.06]"
                viewBox="0 0 1440 900"
                fill="none"
                preserveAspectRatio="xMidYMid slice"
              >
                {/* Top-right topographic contour lines */}
                <path
                  d="M 1020 -20 C 1080 90, 1140 50, 1210 140 C 1275 225, 1360 190, 1465 265"
                  stroke="currentColor"
                  strokeWidth="1.2"
                />
                <path
                  d="M 1080 -25 C 1135 70, 1185 35, 1250 115 C 1310 190, 1390 165, 1470 225"
                  stroke="currentColor"
                  strokeWidth="1.1"
                />
                <path
                  d="M 1145 -25 C 1190 50, 1230 20, 1290 92 C 1345 158, 1410 140, 1475 188"
                  stroke="currentColor"
                  strokeWidth="1"
                />
                <path
                  d="M 1210 -20 C 1245 35, 1280 12, 1332 72 C 1380 128, 1430 115, 1475 152"
                  stroke="currentColor"
                  strokeWidth="0.9"
                />

                {/* Bottom-right topographic contour lines */}
                <path
                  d="M 960 920 C 1030 820, 1110 865, 1195 770 C 1275 680, 1365 710, 1465 620"
                  stroke="currentColor"
                  strokeWidth="1.2"
                />
                <path
                  d="M 1025 925 C 1090 835, 1160 875, 1240 790 C 1315 710, 1395 735, 1475 655"
                  stroke="currentColor"
                  strokeWidth="1.1"
                />
                <path
                  d="M 1095 925 C 1152 848, 1212 885, 1286 812 C 1354 745, 1420 762, 1480 695"
                  stroke="currentColor"
                  strokeWidth="1"
                />
                <path
                  d="M 1165 925 C 1215 862, 1265 894, 1330 835 C 1388 782, 1438 794, 1480 738"
                  stroke="currentColor"
                  strokeWidth="0.9"
                />
              </svg>
            </div>

            <div className="relative z-10 lg:flex lg:h-[calc(100vh-5.5rem)] lg:flex-col lg:overflow-hidden">
              {/* Top Editorial Intro Heading */}
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3 }}
                className="mb-5 lg:shrink-0"
              >
                <h1 className="text-[1.9rem] font-extrabold leading-tight tracking-[-0.03em] text-[#1F1B18] dark:text-[#F5F0E8] sm:text-[2.15rem]">
                  Plan your next{" "}
                  <span className="relative inline-block">
                    advent
                    <span className="relative inline-block">
                      ure.
                      <span
                        aria-hidden="true"
                        className="absolute -bottom-0.5 -left-1 -right-2 h-1.5 -rotate-[1.5deg] rounded-full bg-[#F6E5A6] dark:bg-[#7A6630]/80"
                      />
                    </span>
                  </span>
                </h1>
                <p className="mt-1 text-sm text-[#5C534B] dark:text-[#B5ABA0]">
                  Set your trip details. We&apos;ll put the journey together.
                </p>
              </motion.div>

              <div className="grid gap-7 lg:min-h-0 lg:flex-1 lg:grid-cols-12 lg:overflow-hidden">
            {/* Left Sidebar: Independent Scroll Container on Desktop */}
            <motion.section
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3 }}
              className="journal-scroll space-y-5 lg:col-span-4 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pb-8 lg:pr-2"
            >
              <div className="rounded-xl border border-[#D6CFC4] bg-white p-6 shadow-[0_6px_22px_-12px_rgba(31,27,24,0.12)] dark:border-[#36312C] dark:bg-[#201D1A] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.55)]">
                <h2 className="relative inline-block text-lg font-extrabold tracking-tight text-[#1F1B18] dark:text-[#F5F0E8]">
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0.5 -z-0 h-2 -rotate-[0.6deg] rounded-[2px] bg-[#F6E5A6]/80 dark:bg-[#5E4E25]/65"
                  />
                  <span className="relative z-10">Plan your trip</span>
                </h2>
                <p className="mt-1 text-xs text-[#5C534B] dark:text-[#B5ABA0]">
                  Pick your dates and budget — we&apos;ll handle the rest.
                </p>

                <form onSubmit={handleGenerate} className="mt-5 space-y-3.5">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-semibold text-[#3C352F] dark:text-[#DDD3C7]">
                        <MapPin className="h-3.5 w-3.5 text-[#5C534B] dark:text-[#B5ABA0]" />
                        From
                      </label>
                      <input
                        value={origin}
                        onChange={(e) => setOrigin(e.target.value)}
                        placeholder="e.g. Delhi"
                        required
                        className="mt-1 w-full rounded-lg border border-[#D6CFC4] bg-[#FAF6F0] px-3 py-2 text-sm text-[#1F1B18] placeholder:text-[#8C8177] transition focus:border-[#A85232] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#A85232]/15 dark:border-[#36312C] dark:bg-[#161412] dark:text-[#F5F0E8] dark:placeholder:text-[#7D7368] dark:focus:border-[#C4623E] dark:focus:ring-[#C4623E]/20"
                      />
                    </div>
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-semibold text-[#3C352F] dark:text-[#DDD3C7]">
                        <MapPin className="h-3.5 w-3.5 text-[#5C534B] dark:text-[#B5ABA0]" />
                        To
                      </label>
                      <input
                        value={destination}
                        onChange={(e) => setDestination(e.target.value)}
                        placeholder="e.g. Rishikesh"
                        required
                        className="mt-1 w-full rounded-lg border border-[#D6CFC4] bg-[#FAF6F0] px-3 py-2 text-sm text-[#1F1B18] placeholder:text-[#8C8177] transition focus:border-[#A85232] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#A85232]/15 dark:border-[#36312C] dark:bg-[#161412] dark:text-[#F5F0E8] dark:placeholder:text-[#7D7368] dark:focus:border-[#C4623E] dark:focus:ring-[#C4623E]/20"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-semibold text-[#3C352F] dark:text-[#DDD3C7]">
                        <Calendar className="h-3.5 w-3.5 text-[#5C534B] dark:text-[#B5ABA0]" />
                        Start date
                      </label>
                      <input
                        type="date"
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        required
                        className="mt-1 w-full rounded-lg border border-[#D6CFC4] bg-[#FAF6F0] px-3 py-2 text-sm text-[#1F1B18] transition focus:border-[#A85232] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#A85232]/15 dark:border-[#36312C] dark:bg-[#161412] dark:text-[#F5F0E8] dark:focus:border-[#C4623E] dark:focus:ring-[#C4623E]/20"
                      />
                    </div>
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-semibold text-[#3C352F] dark:text-[#DDD3C7]">
                        <Calendar className="h-3.5 w-3.5 text-[#5C534B] dark:text-[#B5ABA0]" />
                        Days
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={days}
                        onChange={(e) => setDays(cleanNumberInput(e.target.value))}
                        placeholder="e.g. 4"
                        required
                        className="mt-1 w-full rounded-lg border border-[#D6CFC4] bg-[#FAF6F0] px-3 py-2 text-sm text-[#1F1B18] placeholder:text-[#8C8177] transition focus:border-[#A85232] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#A85232]/15 dark:border-[#36312C] dark:bg-[#161412] dark:text-[#F5F0E8] dark:placeholder:text-[#7D7368] dark:focus:border-[#C4623E] dark:focus:ring-[#C4623E]/20"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-semibold text-[#3C352F] dark:text-[#DDD3C7]">
                        <Wallet className="h-3.5 w-3.5 text-[#5C534B] dark:text-[#B5ABA0]" />
                        Budget (₹)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={budget}
                        onChange={(e) => setBudget(cleanNumberInput(e.target.value))}
                        placeholder="e.g. 25000"
                        required
                        className="mt-1 w-full rounded-lg border border-[#D6CFC4] bg-[#FAF6F0] px-3 py-2 text-sm text-[#1F1B18] placeholder:text-[#8C8177] transition focus:border-[#A85232] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#A85232]/15 dark:border-[#36312C] dark:bg-[#161412] dark:text-[#F5F0E8] dark:placeholder:text-[#7D7368] dark:focus:border-[#C4623E] dark:focus:ring-[#C4623E]/20"
                      />
                    </div>
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-semibold text-[#3C352F] dark:text-[#DDD3C7]">
                        <Users className="h-3.5 w-3.5 text-[#5C534B] dark:text-[#B5ABA0]" />
                        Travelers
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={travelers}
                        onChange={(e) =>
                          setTravelers(cleanNumberInput(e.target.value))
                        }
                        placeholder="e.g. 2"
                        required
                        className="mt-1 w-full rounded-lg border border-[#D6CFC4] bg-[#FAF6F0] px-3 py-2 text-sm text-[#1F1B18] placeholder:text-[#8C8177] transition focus:border-[#A85232] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#A85232]/15 dark:border-[#36312C] dark:bg-[#161412] dark:text-[#F5F0E8] dark:placeholder:text-[#7D7368] dark:focus:border-[#C4623E] dark:focus:ring-[#C4623E]/20"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-semibold text-[#3C352F] dark:text-[#DDD3C7]">
                      <Compass className="h-3.5 w-3.5 text-[#5C534B] dark:text-[#B5ABA0]" />
                      Style
                    </label>
                    <select
                      value={style}
                      onChange={(e) => setStyle(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#D6CFC4] bg-[#FAF6F0] px-3 py-2 text-sm text-[#1F1B18] transition focus:border-[#A85232] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#A85232]/15 dark:border-[#36312C] dark:bg-[#161412] dark:text-[#F5F0E8] dark:focus:border-[#C4623E] dark:focus:ring-[#C4623E]/20"
                    >
                      <option value="budget">Budget</option>
                      <option value="moderate">Moderate</option>
                      <option value="luxury">Luxury</option>
                    </select>
                  </div>

                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-semibold text-[#3C352F] dark:text-[#DDD3C7]">
                      <Sparkles className="h-3.5 w-3.5 text-[#5C534B] dark:text-[#B5ABA0]" />
                      Interests
                    </label>
                    <input
                      value={interests}
                      onChange={(e) => setInterests(e.target.value)}
                      placeholder="mountains, cafes, temples"
                      className="mt-1 w-full rounded-lg border border-[#D6CFC4] bg-[#FAF6F0] px-3 py-2 text-sm text-[#1F1B18] placeholder:text-[#8C8177] transition focus:border-[#A85232] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#A85232]/15 dark:border-[#36312C] dark:bg-[#161412] dark:text-[#F5F0E8] dark:placeholder:text-[#7D7368] dark:focus:border-[#C4623E] dark:focus:ring-[#C4623E]/20"
                    />
                  </div>

                  {error && (
                    <div className="flex items-start gap-2 rounded-lg border border-red-300/80 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/45 dark:text-red-300">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{error}</span>
                    </div>
                  )}

                  <div className="flex gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={loading}
                      className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#A85232] py-2.5 text-sm font-semibold text-white shadow-[0_6px_16px_-8px_rgba(168,82,50,0.6)] transition hover:bg-[#8E4327] disabled:opacity-60 dark:bg-[#C4623E] dark:hover:bg-[#AE5333]"
                    >
                      {loading ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Building...
                        </>
                      ) : (
                        <>
                          Build Itinerary <ArrowRight className="h-4 w-4" />
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleReset}
                      title="Reset form and clear current itinerary"
                      className="flex items-center justify-center gap-1.5 rounded-lg border border-[#D6CFC4] bg-[#FAF6F0] px-3.5 py-2.5 text-sm font-medium text-[#5C534B] transition hover:border-[#A85232]/50 hover:text-[#A85232] dark:border-[#36312C] dark:bg-[#161412] dark:text-[#D5CBC0] dark:hover:border-[#C4623E]/60 dark:hover:text-[#E28A68]"
                    >
                      <RotateCcw className="h-4 w-4" />
                      Reset
                    </button>
                  </div>
                </form>
              </div>

              {/* Saved Trips History Card */}
              <div className="rounded-xl border border-[#D6CFC4] bg-white p-5 shadow-[0_6px_22px_-12px_rgba(31,27,24,0.12)] dark:border-[#36312C] dark:bg-[#201D1A] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.55)]">
                <div className="flex items-center justify-between border-b border-[#EAE2D6] pb-3 dark:border-[#312C27]">
                  <h3 className="flex items-center gap-2 text-sm font-extrabold tracking-tight text-[#1F1B18] dark:text-[#F5F0E8]">
                    <History className="h-4 w-4 text-[#A85232] dark:text-[#D97A57]" />
                    Saved Trips
                  </h3>
                  <span className="rounded-full bg-[#F6E5A6]/70 px-2.5 py-0.5 text-[11px] font-semibold text-[#4A3B18] dark:bg-[#5E4E25]/60 dark:text-[#F6E8BD]">
                    {history.length} saved
                  </span>
                </div>

                {historyLoading ? (
                  <div className="mt-4 flex items-center justify-center py-6 text-xs text-[#5C534B] dark:text-[#B5ABA0]">
                    <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin text-[#A85232] dark:text-[#D97A57]" />
                    Loading history...
                  </div>
                ) : history.length === 0 ? (
                  <p className="mt-3 text-xs leading-relaxed text-[#5C534B] dark:text-[#B5ABA0]">
                    No saved trips yet. Click &quot;Save Trip&quot; on any
                    itinerary to keep it pinned here.
                  </p>
                ) : (
                  <div className="journal-scroll mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
                    {history.map((item) => {
                      const key = getTripKey(item);
                      const isActive = result && getTripKey(result) === key;
                      const thumbSrc = getDestinationThumbnail(item.destination);
                      return (
                        <div
                          key={key}
                          onClick={() => handleOpenSavedTrip(item)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleOpenSavedTrip(item);
                            }
                          }}
                          className={`flex cursor-pointer items-center gap-2.5 rounded-lg border p-2 transition ${
                            isActive
                              ? "border-[#A85232] border-l-[3px] border-l-[#A85232] bg-[#F9EBB8]/40 dark:border-[#C4623E] dark:border-l-[#C4623E] dark:bg-[#C4623E]/15"
                              : "border-[#E5DDD0] bg-[#FAF6F0] hover:border-[#A85232]/40 hover:bg-[#FFFDF9] dark:border-[#322D28] dark:bg-[#181614] dark:hover:border-[#C4623E]/60 dark:hover:bg-[#2A2622]"
                          }`}
                        >
                          {/* Destination thumbnail photo */}
                          <img
                            src={thumbSrc}
                            alt={item.destination}
                            onError={(e) => {
                              const img = e.currentTarget;
                              if (!img.dataset.fallbackApplied) {
                                img.dataset.fallbackApplied = "true";
                                img.src = "/destinations/default-travel.jpg";
                              }
                            }}
                            className="h-12 w-12 shrink-0 rounded-lg border border-[#DDD5C9] bg-[#EDE4D7] object-cover dark:border-[#3A342E] dark:bg-[#2A2520]"
                          />

                          <div className="min-w-0 flex-1 text-left">
                            <div className="flex items-center justify-between gap-1.5">
                              <p className="truncate text-xs font-bold text-[#1F1B18] dark:text-[#F5F0E8]">
                                {item.origin} → {item.destination}
                              </p>
                              <span className="shrink-0 text-[11px] font-bold text-[#A85232] dark:text-[#E28A68]">
                                ₹
                                {(
                                  item.total_estimated_cost_inr ?? 0
                                ).toLocaleString("en-IN")}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-[10.5px] text-[#5C534B] dark:text-[#A89F94]">
                              {(item.itinerary?.days ?? []).length || item.days}{" "}
                              days · {item.travelers ?? 1} travelers
                              {item.start_date ? ` · ${item.start_date}` : ""}
                            </p>
                          </div>

                          <button
                            type="button"
                            title="Download PDF"
                            aria-label="Download saved itinerary as PDF"
                            onClick={(e) => {
                              e.stopPropagation();
                              downloadItineraryPdf(item, travelerCount);
                            }}
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#D6CFC4] bg-white text-[#5C534B] transition hover:border-[#A85232]/50 hover:text-[#A85232] dark:border-[#36312C] dark:bg-[#201D1A] dark:text-[#D5CBC0] dark:hover:border-[#C4623E]/60 dark:hover:text-[#E28A68]"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            title="Delete trip"
                            aria-label="Delete saved trip"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteTrip(item);
                            }}
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#D6CFC4] bg-white text-[#7A7066] transition hover:border-red-400 hover:text-red-600 dark:border-[#36312C] dark:bg-[#201D1A] dark:text-[#A89E92] dark:hover:border-red-500/60 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Editorial Day Jump Pill Strip (shown when an itinerary is loaded) */}
              {result && !loading && (result.itinerary?.days ?? []).length > 0 && (
                <div className="rounded-xl border border-[#D6CFC4] bg-white p-4 shadow-[0_6px_22px_-12px_rgba(31,27,24,0.12)] dark:border-[#36312C] dark:bg-[#201D1A]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-extrabold tracking-tight text-[#1F1B18] dark:text-[#F5F0E8]">
                      <Calendar className="h-3.5 w-3.5 text-[#A85232] dark:text-[#D97A57]" />
                      Jump to day
                    </span>
                    <span className="text-[10.5px] font-medium text-[#7A7066] dark:text-[#9A8F83]">
                      {(result.itinerary?.days ?? []).length} days
                    </span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {(result.itinerary?.days ?? []).map((day, dIdx) => {
                      const dayNum = day.day_number ?? dIdx + 1;
                      return (
                        <button
                          key={dayNum}
                          type="button"
                          onClick={() => {
                            const target = document.getElementById(
                              `day-${dayNum}`
                            );
                            target?.scrollIntoView({
                              behavior: "smooth",
                              block: "start",
                            });
                          }}
                          className="rounded-full border border-[#E6D292] bg-[#F9EBB8]/75 px-3 py-1 text-[11px] font-bold text-[#4A3B18] transition hover:border-[#A85232] hover:bg-[#A85232] hover:text-white dark:border-[#665529] dark:bg-[#4A3E20]/80 dark:text-[#FAF2D6] dark:hover:border-[#C4623E] dark:hover:bg-[#C4623E]"
                        >
                          Day {dayNum}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </motion.section>

            {/* Right Main Content: Independent Scroll Container on Desktop */}
            <section className="journal-scroll space-y-6 lg:col-span-8 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pb-8 lg:pr-2">
              {!result && !loading && (
                <div className="relative pt-4 sm:pt-8">
                  {/* Editorial Scrapbook Empty-State Collage */}
                  <div className="relative flex flex-col items-center md:flex-row md:items-center md:justify-center">
                    {/* Left: Tilted Polaroid / Taped Himalayan Photo Card */}
                    <motion.div
                      initial={{ opacity: 0, y: 14, rotate: -3 }}
                      animate={{ opacity: 1, y: 0, rotate: -2 }}
                      transition={{ duration: 0.45, ease: "easeOut" }}
                      className="relative z-10 w-full max-w-[300px] shrink-0 md:max-w-[310px]"
                    >
                      {/* Translucent butter-yellow/beige washi tape across top center */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -top-3.5 left-1/2 z-20 h-7 w-28 -translate-x-1/2 rotate-[2deg] bg-[#E8DCC2]/90 shadow-sm backdrop-blur-[1px] dark:bg-[#7A683B]/75"
                        style={{
                          clipPath:
                            "polygon(2% 8%, 98% 0%, 100% 90%, 96% 100%, 4% 96%, 0% 42%)",
                        }}
                      />

                      <div className="rounded-[4px] border border-[#E5DDD0] bg-[#FFFDF9] p-3 pb-5 shadow-[0_18px_40px_-16px_rgba(31,27,24,0.24)] dark:border-[#3A342E] dark:bg-[#26221E] dark:shadow-[0_22px_48px_-16px_rgba(0,0,0,0.75)]">
                        <div className="relative aspect-[4/5] w-full overflow-hidden rounded-[2px] bg-gradient-to-br from-[#D6E1E6] via-[#C8D4C9] to-[#E6D6C2] dark:from-[#263238] dark:via-[#2B332C] dark:to-[#332B24]">
                          {!failedImgs["/images/dharamshala-hero.jpg"] && (
                            <img
                              src="/images/dharamshala-hero.jpg"
                              alt="Snow-capped Dhauladhar peaks and prayer flags in Dharamshala"
                              onError={() =>
                                setFailedImgs((prev) => ({
                                  ...prev,
                                  "/images/dharamshala-hero.jpg": true,
                                }))
                              }
                              className="h-full w-full object-cover"
                            />
                          )}
                        </div>
                      </div>
                    </motion.div>

                    {/* Right: Overlapping Warm Cream Paper Note Card */}
                    <motion.div
                      initial={{ opacity: 0, y: 18 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.45, delay: 0.1, ease: "easeOut" }}
                      className="relative z-20 -mt-6 w-full max-w-[360px] rounded-[6px] border border-[#E5DDD0] bg-[#FFFDF9] p-6 shadow-[0_18px_40px_-18px_rgba(31,27,24,0.2)] dark:border-[#3A342E] dark:bg-[#221F1B] dark:shadow-[0_22px_50px_-18px_rgba(0,0,0,0.75)] md:-ml-10 md:mt-4 md:max-w-[370px] sm:p-7"
                    >
                      {/* Playful pale yellow doodle sunburst rays at top-right */}
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 44 44"
                        className="pointer-events-none absolute -right-4 -top-5 h-11 w-11 text-[#E9C96E] dark:text-[#C9A84C]"
                        fill="none"
                      >
                        <path
                          d="M 10 26 L 18 11"
                          stroke="currentColor"
                          strokeWidth="2.6"
                          strokeLinecap="round"
                        />
                        <path
                          d="M 19 30 L 34 15"
                          stroke="currentColor"
                          strokeWidth="2.6"
                          strokeLinecap="round"
                        />
                        <path
                          d="M 24 37 L 40 31"
                          stroke="currentColor"
                          strokeWidth="2.6"
                          strokeLinecap="round"
                        />
                      </svg>

                      <h3 className="text-[1.6rem] font-extrabold leading-tight tracking-[-0.03em] text-[#1F1B18] dark:text-[#F5F0E8]">
                        Your itinerary awaits.
                      </h3>
                      <p className="mt-2 text-xs leading-relaxed text-[#5C534B] dark:text-[#BDB2A6]">
                        Enter your destination and budget on the left, or open
                        any trip pinned in Saved Trips.
                      </p>

                      {/* Compact "What you'll get" inner box */}
                      <div className="mt-5 rounded-lg border border-[#EAE2D6] bg-[#FAF6F0]/90 p-3.5 dark:border-[#35302A] dark:bg-[#191614]">
                        <p className="mb-2.5 text-xs font-extrabold tracking-tight text-[#1F1B18] dark:text-[#F5F0E8]">
                          What you&apos;ll get
                        </p>
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-3 rounded-md border border-[#E6DFD4] bg-white px-3 py-2 dark:border-[#322D28] dark:bg-[#221F1B]">
                            <span className="flex shrink-0 items-center gap-2 text-xs font-semibold text-[#1F1B18] dark:text-[#F0EAE0]">
                              <Calendar className="h-3.5 w-3.5 text-[#A85232] dark:text-[#D97A57]" />
                              Day-by-day plan
                            </span>
                            <div className="hidden flex-1 flex-col gap-1 sm:flex">
                              <span className="h-1.5 w-full rounded-full bg-[#E5E0D8] dark:bg-[#38332E]" />
                              <span className="h-1.5 w-3/4 rounded-full bg-[#EFEBE4] dark:bg-[#2E2925]" />
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-3 rounded-md border border-[#E6DFD4] bg-white px-3 py-2 dark:border-[#322D28] dark:bg-[#221F1B]">
                            <span className="flex shrink-0 items-center gap-2 text-xs font-semibold text-[#1F1B18] dark:text-[#F0EAE0]">
                              <MapPin className="h-3.5 w-3.5 text-[#A85232] dark:text-[#D97A57]" />
                              Places &amp; activities
                            </span>
                            <div className="hidden flex-1 flex-col gap-1 sm:flex">
                              <span className="h-1.5 w-11/12 rounded-full bg-[#E5E0D8] dark:bg-[#38332E]" />
                              <span className="h-1.5 w-2/3 rounded-full bg-[#EFEBE4] dark:bg-[#2E2925]" />
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-3 rounded-md border border-[#E6DFD4] bg-white px-3 py-2 dark:border-[#322D28] dark:bg-[#221F1B]">
                            <span className="flex shrink-0 items-center gap-2 text-xs font-semibold text-[#1F1B18] dark:text-[#F0EAE0]">
                              <Wallet className="h-3.5 w-3.5 text-[#A85232] dark:text-[#D97A57]" />
                              Estimated expenses
                            </span>
                            <div className="hidden flex-1 flex-col gap-1 sm:flex">
                              <span className="h-1.5 w-4/5 rounded-full bg-[#E5E0D8] dark:bg-[#38332E]" />
                              <span className="h-1.5 w-1/2 rounded-full bg-[#EFEBE4] dark:bg-[#2E2925]" />
                            </div>
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  </div>

                  {/* Delicate dashed terracotta route path curving between two map pins */}
                  <div
                    aria-hidden="true"
                    className="mx-auto mt-6 hidden max-w-md justify-end pr-6 sm:flex"
                  >
                    <svg
                      viewBox="0 0 320 72"
                      className="h-16 w-72 text-[#A85232] dark:text-[#D97A57]"
                      fill="none"
                    >
                      <path
                        d="M 28 54 C 95 62, 130 16, 200 28 C 245 36, 265 26, 286 16"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeDasharray="5 6"
                        strokeLinecap="round"
                        opacity="0.7"
                      />
                      {/* Left pin */}
                      <g transform="translate(26, 48)">
                        <path
                          d="M 0 -18 C -5.5 -18 -9.5 -14 -9.5 -8.5 C -9.5 -2.5 0 6 0 6 C 0 6 9.5 -2.5 9.5 -8.5 C 9.5 -14 5.5 -18 0 -18 Z"
                          fill="currentColor"
                        />
                        <circle
                          cx="0"
                          cy="-9"
                          r="3.2"
                          className="fill-[#FAF6F0] dark:fill-[#161412]"
                        />
                      </g>
                      {/* Right pin */}
                      <g transform="translate(288, 18)">
                        <path
                          d="M 0 -18 C -5.5 -18 -9.5 -14 -9.5 -8.5 C -9.5 -2.5 0 6 0 6 C 0 6 9.5 -2.5 9.5 -8.5 C 9.5 -14 5.5 -18 0 -18 Z"
                          fill="currentColor"
                        />
                        <circle
                          cx="0"
                          cy="-9"
                          r="3.2"
                          className="fill-[#FAF6F0] dark:fill-[#161412]"
                        />
                      </g>
                    </svg>
                  </div>
                </div>
              )}

              {/* Paper Journal Drafting Progress State */}
              {loading && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex min-h-[320px] flex-col justify-between overflow-hidden rounded-xl border border-[#D6CFC4] bg-white p-8 shadow-[0_6px_22px_-12px_rgba(31,27,24,0.12)] dark:border-[#36312C] dark:bg-[#201D1A]"
                >
                  <div className="flex items-center justify-between border-b border-[#EAE2D6] pb-3.5 text-xs dark:border-[#312C27]">
                    <span className="inline-flex items-center gap-2 font-bold uppercase tracking-wider text-[#1F1B18] dark:text-[#F5F0E8]">
                      <span className="h-2 w-2 rounded-full bg-[#A85232] dark:bg-[#C4623E]" />
                      {origin} → {destination}
                    </span>
                    <span className="rounded-full bg-[#F9EBB8] px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#4A3B18] dark:bg-[#5E4E25] dark:text-[#FAF2D6]">
                      0{activeStep + 1} / 0{LOADING_STEPS.length}
                    </span>
                  </div>

                  <div className="my-10">
                    <h3 className="text-2xl font-extrabold tracking-tight text-[#1F1B18] dark:text-[#F5F0E8]">
                      {LOADING_STEPS[activeStep].title}
                    </h3>
                    <p className="mt-2 text-sm text-[#5C534B] dark:text-[#B5ABA0]">
                      {LOADING_STEPS[activeStep].detail}
                    </p>
                  </div>

                  <div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EFE8DC] dark:bg-[#2E2924]">
                      <motion.div
                        className="h-full rounded-full bg-[#A85232] dark:bg-[#C4623E]"
                        initial={{ width: "0%" }}
                        animate={{ width: `${progressPct}%` }}
                        transition={{ duration: 0.6, ease: "easeInOut" }}
                      />
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2 text-[11px]">
                      {LOADING_STEPS.map((s, idx) => (
                        <span
                          key={s.short}
                          className={`rounded-full px-2.5 py-0.5 transition-colors duration-300 ${
                            idx === activeStep
                              ? "bg-[#F9EBB8] font-bold text-[#1F1B18] dark:bg-[#5E4E25]/80 dark:text-[#FAF2D6]"
                              : idx < activeStep
                              ? "bg-[#D7E3D4]/65 font-medium text-[#354632] dark:bg-[#2C372B] dark:text-[#C4D3BF]"
                              : "text-[#9C9084] dark:text-[#6E655B]"
                          }`}
                        >
                          {idx + 1}. {s.short}
                        </span>
                      ))}
                    </div>
                  </div>
                </motion.div>
              )}

              {result && !loading && (
                <motion.div
                  key={getTripKey(result)}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25 }}
                  className="space-y-6"
                >
                  {/* Summary Header: Travel Dossier Cover Card */}
                  <div className="relative overflow-hidden rounded-xl border border-[#D6CFC4] bg-white p-6 shadow-[0_8px_26px_-14px_rgba(31,27,24,0.14)] dark:border-[#36312C] dark:bg-[#201D1A] dark:shadow-[0_12px_30px_-14px_rgba(0,0,0,0.6)]">
                    {/* Subtle decorative top tape rule */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#A85232] via-[#F6E5A6] to-[#C6DCE4] opacity-85 dark:from-[#C4623E] dark:via-[#6E5B29] dark:to-[#3A5560]"
                    />

                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="max-w-xl">
                        <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#A85232] dark:text-[#D97A57]">
                          {result.origin} → {result.destination}
                        </p>
                        <h2 className="mt-1.5 text-2xl font-extrabold tracking-tight text-[#1F1B18] dark:text-[#F5F0E8]">
                          <span className="relative inline-block">
                            <span
                              aria-hidden="true"
                              className="absolute inset-x-0 bottom-0.5 -z-0 h-2.5 -rotate-[0.4deg] rounded-[2px] bg-[#F6E5A6]/80 dark:bg-[#5E4E25]/60"
                            />
                            <span className="relative z-10">
                              {result.itinerary?.trip_title}
                            </span>
                          </span>
                        </h2>
                        <p className="mt-2 text-sm leading-relaxed text-[#5C534B] dark:text-[#BDB2A6]">
                          {result.itinerary?.summary}
                        </p>
                      </div>

                      <div className="flex flex-col items-end gap-2">
                        {(() => {
                          const est = result.total_estimated_cost_inr ?? 0;
                          const bud = result.budget_inr ?? 0;
                          const diff = bud - est; // positive = under budget, negative = over budget
                          const absDiff = Math.abs(diff);
                          const isUnder =
                            bud > 0
                              ? est <= bud
                              : (result.is_under_budget ?? result.budget_ok);

                          let statusLabel = "Under Budget";
                          let statusSub =
                            diff === 0
                              ? "Exact budget fit"
                              : `₹${absDiff.toLocaleString("en-IN")} saved`;
                          let badgeClass =
                            "border border-[#B6CBB2] bg-[#D7E3D4]/75 text-[#2F422D] dark:border-[#495C46] dark:bg-[#2C372B] dark:text-[#CAD9C5]";

                          if (!isUnder) {
                            statusLabel = "Over Budget";
                            statusSub = `₹${absDiff.toLocaleString("en-IN")} over budget`;
                            badgeClass =
                              "border border-[#E5B8A8] bg-[#F8E4DD] text-[#8A3520] dark:border-[#783A2C] dark:bg-[#3A211C] dark:text-[#F2B1A0]";
                          }

                          return (
                            <div className="flex flex-col items-end gap-1">
                              <div
                                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold ${badgeClass}`}
                              >
                                {!isUnder ? (
                                  <AlertCircle className="h-3.5 w-3.5" />
                                ) : (
                                  <Check className="h-3.5 w-3.5" />
                                )}
                                {statusLabel} · ₹{est.toLocaleString("en-IN")} / ₹
                                {bud.toLocaleString("en-IN")}
                              </div>
                              <p
                                className={`text-[11px] font-semibold ${
                                  !isUnder
                                    ? "text-[#9C3B22] dark:text-[#F2B1A0]"
                                    : "text-[#425C3E] dark:text-[#B4CCB0]"
                                }`}
                              >
                                {statusSub}
                              </p>
                            </div>
                          );
                        })()}

                        <p className="text-[11px] text-[#5C534B] dark:text-[#B5ABA0]">
                          Group total ({travelerCount} travelers) · ₹
                          {Math.round(
                            (result.total_estimated_cost_inr ?? 0) /
                              travelerCount
                          ).toLocaleString("en-IN")}
                          /person
                        </p>

                        {/* Action Buttons: Save Trip & Download PDF */}
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleSaveTrip(result)}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
                              isCurrentTripSaved || savedNotice
                                ? "border-[#B6CBB2] bg-[#D7E3D4]/80 text-[#2F422D] dark:border-[#495C46] dark:bg-[#2C372B] dark:text-[#CAD9C5]"
                                : "border-[#D6A693] bg-[#FBF0EB] text-[#A85232] hover:bg-[#A85232] hover:text-white dark:border-[#784736] dark:bg-[#33221C] dark:text-[#E28A68] dark:hover:bg-[#C4623E] dark:hover:text-white"
                            }`}
                          >
                            {isCurrentTripSaved || savedNotice ? (
                              <>
                                <BookmarkCheck className="h-3.5 w-3.5" />
                                Saved
                              </>
                            ) : (
                              <>
                                <Bookmark className="h-3.5 w-3.5" />
                                Save Trip
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              downloadItineraryPdf(result, travelerCount)
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D6CFC4] bg-[#FAF6F0] px-3.5 py-1.5 text-xs font-semibold text-[#1F1B18] transition hover:border-[#A85232]/50 hover:text-[#A85232] dark:border-[#36312C] dark:bg-[#181614] dark:text-[#F0EAE0] dark:hover:border-[#C4623E]/60 dark:hover:text-[#E28A68]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Download PDF
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="mt-5 flex flex-wrap gap-5 border-t border-[#EAE2D6] pt-4 text-xs text-[#5C534B] dark:border-[#312C27] dark:text-[#B5ABA0]">
                      <span className="flex items-center gap-1.5 font-medium">
                        <Calendar className="h-3.5 w-3.5 text-[#A85232] dark:text-[#D97A57]" />
                        {(result.itinerary?.days ?? []).length} Days
                      </span>
                      <span className="flex items-center gap-1.5 font-medium">
                        <Users className="h-3.5 w-3.5 text-[#A85232] dark:text-[#D97A57]" />
                        {travelerCount} Travelers
                      </span>
                      {isRoadRouteAvailable(result) && (
                        <span className="flex items-center gap-1.5 font-medium">
                          <Navigation className="h-3.5 w-3.5 text-[#A85232] dark:text-[#D97A57]" />
                          {result.road_route?.distance_km} km road route
                        </span>
                      )}
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
                      {Object.entries(
                        result.estimated_cost_breakdown || {}
                      ).map(([key, val]) => (
                        <div
                          key={key}
                          className="rounded-lg border border-[#E5DDD0] bg-[#FAF6F0] px-3.5 py-2.5 dark:border-[#322D28] dark:bg-[#1A1714]"
                        >
                          <p className="text-[11px] font-medium capitalize text-[#5C534B] dark:text-[#B5ABA0]">
                            {key.replace("_inr", "").replace("_", " ")}
                          </p>
                          <p className="mt-0.5 text-sm font-extrabold text-[#1F1B18] dark:text-[#F5F0E8]">
                            ₹{Number(val ?? 0).toLocaleString("en-IN")}
                          </p>
                          <p className="text-[10px] text-[#7A7066] dark:text-[#9A8F83]">
                            ₹
                            {Math.round(
                              Number(val ?? 0) / travelerCount
                            ).toLocaleString("en-IN")}
                            /person
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Transport Comparison */}
                  {(() => {
                    const roadOk = isRoadRouteAvailable(result);
                    const isIntl = Boolean(
                      result.is_international ||
                        result.road_route?.is_international
                    );
                    const visibleOptions = (
                      result.itinerary?.transport_comparison || []
                    ).filter((opt) => {
                      const mode = (opt.mode || "").toLowerCase();
                      const bestFor = (opt.best_for || "").toLowerCase();
                      const duration = (opt.duration || "").toLowerCase();
                      if (
                        bestFor.includes("not recommended") ||
                        bestFor.includes("not applicable") ||
                        duration.includes("not recommended") ||
                        duration.includes("not applicable")
                      ) {
                        return false;
                      }
                      const isRoadOpt =
                        mode.includes("road") ||
                        mode.includes("rental") ||
                        mode.includes("car") ||
                        mode.includes("drive");
                      if (!roadOk && isRoadOpt) return false;
                      if (
                        isIntl &&
                        (mode.includes("train") ||
                          mode.includes("rail") ||
                          mode.includes("bus"))
                      ) {
                        return false;
                      }
                      return true;
                    });
                    if (visibleOptions.length === 0) return null;
                    return (
                      <div className="rounded-xl border border-[#D6CFC4] bg-white p-6 shadow-[0_6px_22px_-12px_rgba(31,27,24,0.12)] dark:border-[#36312C] dark:bg-[#201D1A]">
                        <h3 className="text-sm font-extrabold tracking-tight text-[#1F1B18] dark:text-[#F5F0E8]">
                          How to reach — Estimated Fares
                        </h3>
                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                          {visibleOptions.map((opt, idx) => (
                            <div
                              key={idx}
                              className="flex flex-col justify-between rounded-lg border border-[#E5DDD0] bg-[#FAF6F0] p-4 transition hover:border-[#D6CFC4] dark:border-[#322D28] dark:bg-[#1A1714]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex items-center gap-2 text-sm font-bold text-[#1F1B18] dark:text-[#F5F0E8]">
                                  {getTransportIcon(opt.mode)}
                                  {opt.mode}
                                </span>
                                <span className="text-sm font-extrabold text-[#A85232] dark:text-[#E28A68]">
                                  ₹
                                  {Number(
                                    opt.approx_fare_inr ?? 0
                                  ).toLocaleString("en-IN")}
                                </span>
                              </div>
                              <p className="mt-2 text-xs text-[#5C534B] dark:text-[#B5ABA0]">
                                <Clock className="mr-1 inline h-3 w-3" />
                                {opt.duration}
                              </p>
                              <p className="mt-1 text-xs text-[#3C352F] dark:text-[#D5CBC0]">
                                {opt.best_for}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Destination Map: Pinned Paper Map Frame */}
                  {result.weather?.coordinates && (
                    <div className="relative rounded-xl border border-[#D6CFC4] bg-white p-5 shadow-[0_6px_22px_-12px_rgba(31,27,24,0.12)] dark:border-[#36312C] dark:bg-[#201D1A]">
                      {/* Subtle pinned washi-tape accent */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -top-2.5 left-1/2 h-5 w-24 -translate-x-1/2 -rotate-[1deg] bg-[#C6DCE4]/85 shadow-sm dark:bg-[#3A5560]/75"
                        style={{
                          clipPath:
                            "polygon(2% 10%, 98% 0%, 100% 88%, 94% 100%, 0% 94%, 3% 45%)",
                        }}
                      />
                      <h3 className="mb-3 text-sm font-extrabold tracking-tight text-[#1F1B18] dark:text-[#F5F0E8]">
                        Destination Map — {result.weather.city}
                      </h3>
                      <TripMap
                        lat={result.weather.coordinates.lat}
                        lon={result.weather.coordinates.lon}
                        city={result.weather.city}
                        country={result.weather.country}
                      />
                    </div>
                  )}

                  {/* Day-by-Day Detailed Timeline */}
                  <div className="space-y-4">
                    <h3 className="px-0.5 text-base font-extrabold tracking-tight text-[#1F1B18] dark:text-[#F5F0E8]">
                      Daily Itinerary
                    </h3>
                    {(result.itinerary?.days ?? []).map((day, dIdx) => {
                      const forecast = result.weather?.daily_forecast?.[dIdx];
                      const weatherBadge = getWeatherBadge(forecast);
                      const dayTotal = day.estimated_day_cost_inr ?? 0;

                      return (
                        <div
                          key={day.day_number ?? dIdx}
                          id={`day-${day.day_number ?? dIdx + 1}`}
                          className="scroll-mt-4 overflow-hidden rounded-xl border border-[#D6CFC4] bg-white shadow-[0_6px_22px_-12px_rgba(31,27,24,0.12)] dark:border-[#36312C] dark:bg-[#201D1A]"
                        >
                          {/* Butter-yellow header bar matching Login postcard */}
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6D292] bg-[#F9EBB8] px-5 py-3 dark:border-[#665529] dark:bg-[#4A3E20]">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[#A85232] dark:text-[#F0C982]">
                                  Day {day.day_number ?? dIdx + 1}
                                </span>
                                {weatherBadge && (
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${weatherBadge.className}`}
                                  >
                                    {weatherBadge.icon}
                                    {weatherBadge.label} · {weatherBadge.temp}
                                  </span>
                                )}
                              </div>
                              <h4 className="mt-1 text-lg font-extrabold tracking-tight text-[#1F1B18] dark:text-[#FAF2D6]">
                                {day.title}
                              </h4>
                            </div>
                            <span className="flex items-center gap-1.5 rounded-full border border-[#E0CC89] bg-white/80 px-3 py-1 text-xs font-bold text-[#1F1B18] dark:border-[#6E5C2E] dark:bg-[#201D1A]/85 dark:text-[#F5F0E8]">
                              <Wallet className="h-3.5 w-3.5 text-[#A85232] dark:text-[#D97A57]" />{" "}
                              ₹{dayTotal.toLocaleString("en-IN")} total
                              <span className="font-normal text-[#5C534B] dark:text-[#B5ABA0]">
                                (₹
                                {Math.round(
                                  dayTotal / travelerCount
                                ).toLocaleString("en-IN")}
                                /person)
                              </span>
                            </span>
                          </div>

                          <div className="p-5 sm:p-6">
                            {day.cost_breakdown && (
                              <div className="mb-4 flex flex-wrap items-center gap-2 text-[11px] text-[#3C352F] dark:text-[#D5CBC0]">
                                <span className="font-semibold text-[#5C534B] dark:text-[#B5ABA0]">
                                  Group total ({travelerCount} travelers):
                                </span>
                                {day.cost_breakdown.stay_inr !== undefined && (
                                  <span className="flex items-center gap-1 rounded-full border border-[#E5DDD0] bg-[#FAF6F0] px-2.5 py-1 dark:border-[#36312C] dark:bg-[#181614]">
                                    <BedDouble className="h-3 w-3 text-[#A85232] dark:text-[#D97A57]" />{" "}
                                    Stay ₹
                                    {(
                                      day.cost_breakdown.stay_inr ?? 0
                                    ).toLocaleString("en-IN")}
                                  </span>
                                )}
                                {day.cost_breakdown.food_inr !== undefined && (
                                  <span className="flex items-center gap-1 rounded-full border border-[#E5DDD0] bg-[#FAF6F0] px-2.5 py-1 dark:border-[#36312C] dark:bg-[#181614]">
                                    <Utensils className="h-3 w-3 text-[#A85232] dark:text-[#D97A57]" />{" "}
                                    Food ₹
                                    {(
                                      day.cost_breakdown.food_inr ?? 0
                                    ).toLocaleString("en-IN")}
                                  </span>
                                )}
                                {day.cost_breakdown.local_travel_inr !==
                                  undefined && (
                                  <span className="flex items-center gap-1 rounded-full border border-[#E5DDD0] bg-[#FAF6F0] px-2.5 py-1 dark:border-[#36312C] dark:bg-[#181614]">
                                    <Car className="h-3 w-3 text-[#A85232] dark:text-[#D97A57]" />{" "}
                                    Local Travel ₹
                                    {(
                                      day.cost_breakdown.local_travel_inr ?? 0
                                    ).toLocaleString("en-IN")}
                                  </span>
                                )}
                                {day.cost_breakdown.activities_inr !==
                                  undefined && (
                                  <span className="flex items-center gap-1 rounded-full border border-[#E5DDD0] bg-[#FAF6F0] px-2.5 py-1 dark:border-[#36312C] dark:bg-[#181614]">
                                    <Ticket className="h-3 w-3 text-[#A85232] dark:text-[#D97A57]" />{" "}
                                    Activities ₹
                                    {(
                                      day.cost_breakdown.activities_inr ?? 0
                                    ).toLocaleString("en-IN")}
                                  </span>
                                )}
                              </div>
                            )}

                            {day.stops && day.stops.length > 0 && (
                              <div className="relative space-y-3">
                                {/* Vertical timeline hairline behind numbered terracotta circles */}
                                {day.stops.length > 1 && (
                                  <span
                                    aria-hidden="true"
                                    className="absolute bottom-6 left-[25px] top-6 w-px bg-[#D6C5B2] dark:bg-[#4A4138]"
                                  />
                                )}
                                {day.stops.map((stop, idx) => {
                                  const stopCost = stop.approx_cost_inr ?? 0;
                                  return (
                                    <div
                                      key={idx}
                                      className="relative flex gap-3.5 rounded-lg border border-[#EAE2D6] bg-[#FAF6F0] p-3.5 transition hover:border-[#D6CFC4] hover:bg-[#FDFBF7] dark:border-[#322D28] dark:bg-[#181614] dark:hover:border-[#423B34] dark:hover:bg-[#1C1A17]"
                                    >
                                      <div className="relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#A85232] text-xs font-bold text-white shadow-sm dark:bg-[#C4623E]">
                                        {idx + 1}
                                      </div>
                                      <div className="flex-1">
                                        <div className="flex flex-wrap items-start justify-between gap-2">
                                          <p className="text-sm font-bold text-[#1F1B18] dark:text-[#F5F0E8]">
                                            {stop.place}
                                          </p>
                                          <div className="text-right">
                                            <span className="text-xs font-extrabold text-[#A85232] dark:text-[#E28A68]">
                                              {stopCost === 0
                                                ? "Free"
                                                : `₹${stopCost.toLocaleString(
                                                    "en-IN"
                                                  )}`}
                                            </span>
                                            {stopCost > 0 && (
                                              <p className="text-[10px] text-[#7A7066] dark:text-[#9A8F83]">
                                                ₹
                                                {Math.round(
                                                  stopCost / travelerCount
                                                ).toLocaleString("en-IN")}
                                                /person
                                              </p>
                                            )}
                                          </div>
                                        </div>
                                        <p className="mt-0.5 text-xs leading-relaxed text-[#5C534B] dark:text-[#BDB2A6]">
                                          {stop.activity}
                                        </p>
                                        <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-[#7A7066] dark:text-[#9A8F83]">
                                          <span className="flex items-center gap-1">
                                            <Clock className="h-3 w-3" />{" "}
                                            {stop.time}
                                          </span>
                                          <span className="flex items-center gap-1">
                                            <Navigation className="h-3 w-3" />{" "}
                                            {stop.travel_from_prev}
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {weatherBadge?.isRainy && day.rain_backup && (
                              <div className="mt-4 flex items-start gap-2 rounded-lg border border-[#A4C1CC] bg-[#C6DCE4]/45 px-3.5 py-2.5 text-xs text-[#233942] dark:border-[#466370] dark:bg-[#2C424B]/60 dark:text-[#DCECF2]">
                                <CloudRain className="mt-0.5 h-4 w-4 shrink-0 text-[#3B6B80] dark:text-[#9BC4D4]" />
                                <span>
                                  <strong>
                                    High rain chance (
                                    {forecast?.rain_probability_pct}
                                    %) — Indoor / Alternate plan:
                                  </strong>{" "}
                                  {day.rain_backup}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Packing & Booking Links */}
                  <div className="grid gap-5 sm:grid-cols-2">
                    <div className="rounded-xl border border-[#D6CFC4] bg-white p-6 shadow-[0_6px_22px_-12px_rgba(31,27,24,0.12)] dark:border-[#36312C] dark:bg-[#201D1A]">
                      <h3 className="flex items-center gap-2 text-sm font-extrabold tracking-tight text-[#1F1B18] dark:text-[#F5F0E8]">
                        <Luggage className="h-4 w-4 text-[#A85232] dark:text-[#D97A57]" />
                        Packing List
                      </h3>
                      <ul className="mt-3.5 space-y-2 text-xs text-[#3C352F] dark:text-[#D5CBC0]">
                        {(() => {
                          const baseItems = result.packing_list ?? [];
                          const essentials = [
                            "Power bank & charging cables",
                            "Valid Govt ID & offline booking copies",
                          ];
                          const merged = [...baseItems];
                          for (const ess of essentials) {
                            const exists = merged.some(
                              (item) =>
                                item.trim().toLowerCase() ===
                                ess.trim().toLowerCase()
                            );
                            if (!exists) merged.push(ess);
                          }
                          return merged.map((item, i) => (
                            <li key={i} className="flex items-start gap-2.5">
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#A85232] dark:bg-[#C4623E]" />
                              {item}
                            </li>
                          ));
                        })()}
                      </ul>
                    </div>

                    <div className="rounded-xl border border-[#D6CFC4] bg-white p-6 shadow-[0_6px_22px_-12px_rgba(31,27,24,0.12)] dark:border-[#36312C] dark:bg-[#201D1A]">
                      <h3 className="text-sm font-extrabold tracking-tight text-[#1F1B18] dark:text-[#F5F0E8]">
                        Booking Links
                      </h3>
                      <div className="mt-3.5 flex flex-col gap-2">
                        {Object.entries(result.transport_links || {})
                          .filter(([label]) => {
                            const isIntl = Boolean(
                              result.is_international ||
                                result.road_route?.is_international
                            );
                            if (!isIntl) return true;
                            const k = label.toLowerCase();
                            return !(
                              k.includes("irctc") ||
                              k.includes("confirmtkt") ||
                              k.includes("redbus") ||
                              k.includes("abhibus")
                            );
                          })
                          .map(([label, url]) => (
                            <a
                              key={label}
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center justify-between rounded-lg border border-[#E5DDD0] bg-[#FAF6F0] px-3.5 py-2.5 text-xs font-semibold text-[#1F1B18] transition hover:border-[#A85232]/50 hover:bg-[#FBF0EB] hover:text-[#A85232] dark:border-[#322D28] dark:bg-[#181614] dark:text-[#F0EAE0] dark:hover:border-[#C4623E]/60 dark:hover:bg-[#2D201B] dark:hover:text-[#E28A68]"
                            >
                              <span className="capitalize">
                                {label
                                  .replace("_url", "")
                                  .replaceAll("_", " ")}
                              </span>
                              <ExternalLink className="h-3.5 w-3.5 text-[#7A7066] dark:text-[#9A8F83]" />
                            </a>
                          )
                        )}
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}
            </section>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}