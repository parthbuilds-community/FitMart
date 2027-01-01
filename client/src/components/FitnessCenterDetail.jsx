
import React from "react";

const Stars = ({ rating = 0 }) => {
  const numericRating = Number(rating);

  const safeRating = Number.isFinite(numericRating)
    ? Math.min(5, Math.max(0, numericRating))
    : 0;

  const full = Math.floor(safeRating);
  const half = safeRating - full >= 0.5 ? 1 : 0;
  const empty = 5 - full - half;

  const path =
    "M12 .587l3.668 7.431L24 9.748l-6 5.847L19.335 24 12 19.897 4.665 24 6 15.595 0 9.748l8.332-1.73L12 .587z";

  return (
    <span
      className="inline-flex items-center gap-1"
      role="img"
      aria-label={`${safeRating.toFixed(1)} out of 5 stars`}
    >
      {Array.from({ length: full }).map((_, i) => (
        <svg
          key={`full-${i}`}
          className="w-4 h-4 text-stone-500"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path d={path} fill="currentColor" />
        </svg>
      ))}

      {half ? (
        <svg
          key="half"
          className="w-4 h-4 text-stone-500"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path
            d={path}
            fill="currentColor"
            style={{ opacity: 0.6 }}
          />
        </svg>
      ) : null}

      {Array.from({ length: empty }).map((_, i) => (
        <svg
          key={`empty-${i}`}
          className="w-4 h-4 text-stone-300"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path
            d={path}
            fill="currentColor"
            style={{ opacity: 0.28 }}
          />
        </svg>
      ))}
    </span>
  );
};

export default function FitnessCenterDetail({ center }) {
  if (!center) return null;

  // Validate and normalize the website URL.
  const websiteUrl = (() => {
    const website =
      typeof center.website === "string"
        ? center.website.trim()
        : "";

    if (!website) return null;

    try {
      const normalizedUrl = /^https?:\/\//i.test(website)
        ? website
        : `https://${website}`;

      const url = new URL(normalizedUrl);

      if (
        !["http:", "https:"].includes(url.protocol) ||
        !url.hostname
      ) {
        return null;
      }

      return url.href;
    } catch {
      return null;
    }
  })();

  // Prepare the phone number for a telephone link.
  const phoneNumber =
    typeof center.contact === "string"
      ? center.contact.replace(/[^\d+]/g, "")
      : "";
    const hasPhoneNumber = /\d/.test(phoneNumber);

  // Validate latitude and longitude.
  const lat = Number(center.lat);
  const lng = Number(center.lng);

  const hasCoordinates =
    center.lat !== null &&
    center.lat !== undefined &&
    center.lat !== "" &&
    center.lng !== null &&
    center.lng !== undefined &&
    center.lng !== "" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180;

  // Use coordinates when available; otherwise use the address.
  const destination = hasCoordinates
    ? `${lat},${lng}`
    : [
        center.address,
        center.city,
        center.state,
        center.zip || center.postalCode,
        center.country,
      ]
        .filter(
          (part) => typeof part === "string" && part.trim()
        )
        .join(", ");

  // Build the Google Maps directions URL.
  const directionsUrl = destination
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`
    : null;

  // Safely format the rating.
  const numericRating = Number(center.rating);

  const rating =
    Number.isFinite(numericRating)
      ? Math.min(5, Math.max(0, numericRating)).toFixed(1)
      : "—";

  return (
    <div className="bg-white rounded-2xl p-6 flex flex-col md:flex-row gap-6">

      {/* Fitness centre image */}
      <div className="w-full md:w-1/3 rounded-xl overflow-hidden bg-stone-100 flex items-center justify-center">
        {center.imageUrl ? (
          <img
            src={center.imageUrl}
            alt={center.name || "Fitness centre"}
            className="w-full h-48 object-cover"
            onError={(e) => {
              e.currentTarget.style.display = "none";
            }}
          />
        ) : (
          <div className="text-4xl opacity-20">🏋️</div>
        )}
      </div>

      <div className="flex-1">

        {/* Centre information and Visit button */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[10px] tracking-[0.2em] uppercase text-stone-400 mb-2">
              {center.type?.replace("_", " ")}
            </p>

            <h3 className="font-['DM_Serif_Display'] text-xl text-stone-900">
              {center.name}
            </h3>

            <div className="mt-2 flex items-center gap-3">
              <Stars rating={center.rating} />

              <span className="text-xs text-stone-400">
                {rating}
              </span>

              <span
                className={`text-xs px-2 py-1 rounded-full ${
                  center.isOpen
                    ? "bg-stone-50 text-green-600"
                    : "bg-stone-50 text-red-600"
                }`}
              >
                {center.isOpen ? "Open" : "Closed"}
              </span>
            </div>
          </div>

          <div className="text-right">
            {websiteUrl ? (
              <a
                href={websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs px-4 py-2 rounded-full border border-stone-300 text-stone-700 hover:bg-stone-900 hover:text-white transition-colors inline-block"
              >
                Visit →
              </a>
            ) : (
              <button
                type="button"
                disabled
                title="Website not available"
                className="text-xs px-4 py-2 rounded-full border border-stone-200 text-stone-400 cursor-not-allowed"
              >
                Visit unavailable
              </button>
            )}
          </div>
        </div>

        {/* Address and contact details */}
        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-stone-500">
          <div>
            <p className="text-xs text-stone-400 mb-1">
              Address
            </p>

            <p className="text-sm text-stone-700">
              {center.address || "Address unavailable"}
            </p>

            <p className="text-xs text-stone-400 mt-1">
              {[
                center.city,
                center.state,
                center.zip || center.postalCode,
              ]
                .filter(Boolean)
                .join(", ")}
            </p>
          </div>

          <div>
            <p className="text-xs text-stone-400 mb-1">
              Contact
            </p>

            <p className="text-sm text-stone-700">
              {center.contact || "—"}
            </p>

            <p className="text-xs text-stone-400 mt-2">
              Coordinates
            </p>

            <p className="text-sm text-stone-700">
              {center.lat ?? "N/A"}, {center.lng ?? "N/A"}
            </p>
          </div>
        </div>

        {/* Description */}
        {center.description && (
          <div className="mt-4 text-sm text-stone-500">
            {center.description}
          </div>
        )}

        {/* Action buttons */}
        <div className="mt-4 border-t border-stone-100 pt-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">

          <div className="text-xs text-stone-400">
            Rated by local users · {rating}
          </div>

          <div className="flex items-center gap-3">

            {/* Call button */}
            {hasPhoneNumber ? (
              <a
                href={`tel:${phoneNumber}`}
                className="text-xs border border-stone-300 text-stone-700 px-4 py-2 rounded-full hover:bg-stone-900 hover:text-white transition-colors"
              >
                Call
              </a>
            ) : (
              <button
                type="button"
                disabled
                title="Phone number not available"
                className="text-xs border border-stone-200 text-stone-400 px-4 py-2 rounded-full cursor-not-allowed"
              >
                Call unavailable
              </button>
            )}

            {/* Get Directions button */}
            {directionsUrl ? (
              <a
                href={directionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs border border-stone-300 text-stone-700 px-4 py-2 rounded-full hover:bg-stone-900 hover:text-white transition-colors"
              >
                Get Directions
              </a>
            ) : (
              <button
                type="button"
                disabled
                title="Location not available"
                className="text-xs border border-stone-200 text-stone-400 px-4 py-2 rounded-full cursor-not-allowed"
              >
                Directions unavailable
              </button>
            )}

          </div>
        </div>
      </div>
    </div>
  );
}
