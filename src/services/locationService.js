import { NativeModules } from "react-native";
import { collection, getDocs } from "firebase/firestore";

const ADD_LOCATION_URL =
  "https://us-central1-scaner-billing.cloudfunctions.net/addLocation";

export function makeLocationDocId(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function normalizeLocationKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\bdistrict\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function cleanDistrictName(value) {
  return String(value || "")
    .replace(/\s+District$/i, "")
    .trim();
}

export function findMatchingLocationEntry(entries = [], candidateName, candidateCode = "") {
  const targetId = makeLocationDocId(candidateName);
  const targetKey = normalizeLocationKey(candidateName);
  const upperCode = String(candidateCode || "").trim().toUpperCase();

  for (const entry of entries) {
    if (!entry) continue;
    if (upperCode) {
      const entryIdUpper = String(entry.id || "").trim().toUpperCase();
      const entryCodeUpper = String(entry.code || "").trim().toUpperCase();
      if (entryIdUpper === upperCode || entryCodeUpper === upperCode) {
        return entry;
      }
    }
    if (targetId && String(entry.id || "").trim().toLowerCase() === targetId) {
      return entry;
    }
    if (targetKey && normalizeLocationKey(entry.name) === targetKey) {
      return entry;
    }
  }
  return null;
}

function isSameLocation(a, b) {
  const keyA = normalizeLocationKey(a);
  const keyB = normalizeLocationKey(b);
  return Boolean(keyA && keyB && keyA === keyB);
}

function pickDistinctArea(candidates, city, district, state, country) {
  for (const raw of candidates) {
    const clean = String(raw || "").trim();
    if (!clean) continue;
    if (
      isSameLocation(clean, city) ||
      isSameLocation(clean, district) ||
      isSameLocation(clean, state) ||
      isSameLocation(clean, country)
    ) {
      continue;
    }
    return clean;
  }
  return "";
}

export function parseNominatimAddress(data) {
  const addr = data?.address || {};
  const country = String(addr.country || "").trim();
  const countryCode = String(addr.country_code || "").trim().toUpperCase();
  const state = String(addr.state || addr.region || addr.state_district || "").trim();
  const district = cleanDistrictName(
    addr.state_district || addr.district || (!addr.town && !addr.city ? addr.county : "") || ""
  );
  const city = String(
    addr.city ||
      addr.town ||
      addr.municipality ||
      addr.county ||
      ""
  ).trim();
  const road = String(addr.road || "").trim();
  const locality = pickDistinctArea(
    [
      addr.suburb,
      addr.neighbourhood,
      addr.quarter,
      addr.residential,
      addr.locality,
      addr.village,
      addr.hamlet,
      addr.industrial,
      addr.commercial,
      addr.city_district,
    ],
    city,
    district,
    state,
    country
  );
  const area = composeAreaName(road, locality, city, district, state, country);

  return {
    country,
    countryCode,
    state,
    district: district || city,
    city: city || district,
    area,
    road,
    locality,
    postalCode: String(addr.postcode || "").trim(),
    displayName: String(data?.display_name || "").trim(),
  };
}

function composeAreaName(street, locality, city, district, state, country) {
  const cleanStreet = pickDistinctArea(
    [street],
    city,
    district,
    state,
    country
  );
  const cleanLocality = pickDistinctArea(
    [locality],
    city,
    district,
    state,
    country
  );
  if (cleanStreet && cleanLocality && !isSameLocation(cleanStreet, cleanLocality)) {
    if (cleanStreet.toLowerCase().includes(cleanLocality.toLowerCase())) {
      return cleanStreet;
    }
    return `${cleanStreet}, ${cleanLocality}`;
  }
  return cleanStreet || cleanLocality || "";
}

export function parsePhotonAddress(data, city = "", district = "", state = "", country = "") {
  const features = Array.isArray(data?.features) ? data.features : [];
  let street = "";
  let locality = "";
  let fallbackName = "";

  for (const feat of features) {
    const props = feat?.properties || {};
    if (!street) {
      street = pickDistinctArea(
        [props.street],
        city || props.city || "",
        district || props.county || "",
        state || props.state || "",
        country || props.country || ""
      );
    }
    if (!locality) {
      locality = pickDistinctArea(
        [props.suburb, props.neighbourhood, props.quarter, props.locality, props.district],
        city || props.city || "",
        district || props.county || "",
        state || props.state || "",
        country || props.country || ""
      );
    }
    if (!fallbackName) {
      fallbackName = pickDistinctArea(
        [props.name],
        city || props.city || "",
        district || props.county || "",
        state || props.state || "",
        country || props.country || ""
      );
    }
  }
  return {
    street,
    locality: locality || fallbackName,
    area: composeAreaName(street, locality || fallbackName, city, district, state, country),
  };
}

export function parsePhotonArea(data, city = "", district = "", state = "", country = "") {
  return parsePhotonAddress(data, city, district, state, country).area;
}

export function parseBigDataCloudAddress(data) {
  const country = String(data?.countryName || "").trim();
  const countryCode = String(data?.countryCode || "").trim().toUpperCase();
  const state = String(data?.principalSubdivision || "").trim();
  const admins = Array.isArray(data?.localityInfo?.administrative)
    ? data.localityInfo.administrative
    : [];

  const districtCandidate = admins.find(
    (entry) =>
      /\bdistrict\b/i.test(String(entry?.name || "")) ||
      /\bdistrict\b/i.test(String(entry?.description || "")) ||
      Number(entry?.adminLevel) === 5
  );
  const district = cleanDistrictName(
    districtCandidate?.name || data?.city || data?.locality || ""
  );
  const city = String(data?.city || district || data?.locality || "").trim();
  const area = pickDistinctArea(
    [data?.locality],
    city,
    district,
    state,
    country
  );

  return {
    country,
    countryCode,
    state,
    district: district || city,
    city: city || district,
    area,
    postalCode: String(data?.postcode || "").trim(),
    displayName: [area, city, district, state, country].filter(Boolean).join(", "),
  };
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;
  try {
    const response = await fetch(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchIndianPincodeInfo(postalCode) {
  const cleanPin = String(postalCode || "").trim();
  if (!/^\d{6}$/.test(cleanPin)) return { areas: [], district: "", block: "" };
  try {
    const res = await fetchJsonWithTimeout(
      `https://api.postalpincode.in/pincode/${cleanPin}`,
      { headers: { Accept: "application/json" } },
      6000
    );
    const offices = Array.isArray(res) ? res[0]?.PostOffice : null;
    if (!Array.isArray(offices) || offices.length === 0) {
      return { areas: [], district: "", block: "" };
    }
    const seen = new Set();
    const areas = offices
      .map((o) => String(o?.Name || "").trim())
      .filter((name) => {
        if (!name) return false;
        const key = normalizeLocationKey(name);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    const district = cleanDistrictName(offices[0]?.District || "");
    const block = String(offices[0]?.Block || "").trim();
    return { areas, district, block };
  } catch {
    return { areas: [], district: "", block: "" };
  }
}

export async function fetchIndianPincodeAreas(postalCode) {
  const info = await fetchIndianPincodeInfo(postalCode);
  return info.areas;
}

export async function reverseGeocodeCoordinates(lat, lon) {
  const latitude = Number(lat);
  const longitude = Number(lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error("Invalid GPS coordinates received.");
  }

  let nativeRes = null;
  try {
    const nativeGeocoder = NativeModules?.LocationGeocoder;
    if (nativeGeocoder?.reverseGeocode) {
      nativeRes = await nativeGeocoder.reverseGeocode(latitude, longitude);
    }
  } catch (nativeErr) {
    console.warn("[locationService] Native geocoder fallback:", nativeErr?.message);
  }

  let nominatimRes = null;
  let nominatimError = null;
  try {
    const nominatimUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      latitude
    )}&lon=${encodeURIComponent(longitude)}&addressdetails=1&zoom=18`;
    const data = await fetchJsonWithTimeout(nominatimUrl, {
      headers: {
        Accept: "application/json",
        "Accept-Language": "en",
        "User-Agent": "UpstagePOS/1.0",
      },
    });
    const parsed = parseNominatimAddress(data);
    if (parsed.country && (parsed.state || parsed.city || parsed.district)) {
      nominatimRes = parsed;
    }
  } catch (err) {
    nominatimError = err;
  }

  let bdcRes = null;
  if (!nativeRes && !nominatimRes) {
    try {
      const bdcUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
        latitude
      )}&longitude=${encodeURIComponent(longitude)}&localityLanguage=en`;
      const data = await fetchJsonWithTimeout(bdcUrl, {
        headers: { Accept: "application/json" },
      });
      const parsed = parseBigDataCloudAddress(data);
      if (parsed.country && (parsed.state || parsed.city || parsed.area)) {
        bdcRes = parsed;
      }
    } catch (bdcErr) {
      throw new Error(
        `Unable to resolve address from GPS (${bdcErr?.message || nominatimError?.message || "network error"}).`
      );
    }
  }

  if (!nativeRes && !nominatimRes && !bdcRes) {
    throw new Error("Could not detect address details for your current location.");
  }

  const postalCode = String(
    nativeRes?.postalCode || nominatimRes?.postalCode || bdcRes?.postalCode || ""
  ).trim();
  const country = String(
    nativeRes?.country || nominatimRes?.country || bdcRes?.country || ""
  ).trim();
  const countryCode = String(
    nativeRes?.countryCode || nominatimRes?.countryCode || bdcRes?.countryCode || ""
  )
    .trim()
    .toUpperCase();
  const state = String(
    nativeRes?.state || nominatimRes?.state || bdcRes?.state || ""
  ).trim();

  const pincodeInfo =
    countryCode === "IN" && postalCode
      ? await fetchIndianPincodeInfo(postalCode)
      : { areas: [], district: "", block: "" };

  // Nominatim state_district & India Post District are authoritative for Indian districts
  // even when Android Geocoder leaves subAdminArea blank in towns/villages.
  const district = cleanDistrictName(
    nominatimRes?.district ||
      nativeRes?.district ||
      pincodeInfo.district ||
      bdcRes?.district ||
      ""
  );

  // Prefer official town/city (e.g. Sattur) over village/hamlet (e.g. Chathirapatti)
  const city = String(
    nominatimRes?.city ||
      pincodeInfo.block ||
      nativeRes?.city ||
      bdcRes?.city ||
      district ||
      ""
  ).trim();

  let street = pickDistinctArea(
    [nativeRes?.thoroughfare, nominatimRes?.road],
    city,
    district,
    state,
    country
  );
  let locality = pickDistinctArea(
    [
      nativeRes?.subLocality,
      nativeRes?.city,
      nominatimRes?.locality,
      nativeRes?.area,
      nativeRes?.featureName,
      bdcRes?.area,
    ],
    city,
    district,
    state,
    country
  );

  // If street name is still missing, query Photon for road/street/locality near the coordinates
  if (!street) {
    try {
      const photonUrl = `https://photon.komoot.io/reverse?lon=${encodeURIComponent(
        longitude
      )}&lat=${encodeURIComponent(latitude)}&limit=5`;
      const photonData = await fetchJsonWithTimeout(photonUrl, {
        headers: { Accept: "application/json" },
      });
      const photonRes = parsePhotonAddress(
        photonData,
        city,
        district,
        state,
        country
      );
      if (photonRes.street) street = photonRes.street;
      if (!locality && photonRes.locality) locality = photonRes.locality;
    } catch {
      // Photon is optional enrichment
    }
  }

  const area = composeAreaName(street, locality, city, district, state, country);

  return {
    country,
    countryCode,
    state,
    district: district || city,
    city: city || district,
    area,
    postalCode,
    suggestedAreas: pincodeInfo.areas,
    displayName: [area, city, district, state, country].filter(Boolean).join(", "),
  };
}

export async function addLocationToMaster({
  type,
  name,
  countryCode,
  state,
  district,
  city,
}) {
  const cleanName = String(name || "").trim();
  if (!cleanName || !makeLocationDocId(cleanName)) {
    return null;
  }

  const response = await fetch(ADD_LOCATION_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      data: {
        type,
        name: cleanName,
        countryCode,
        state,
        district,
        city,
      },
    }),
  });

  const responseText = await response.text();
  let responseJson = null;
  try {
    responseJson = JSON.parse(responseText);
  } catch {
    if (!response.ok) {
      throw new Error(`Invalid response from location service (${response.status})`);
    }
  }

  if (!response.ok) {
    const msg = String(responseJson?.error?.message || "");
    const status = String(responseJson?.error?.status || "");
    if (status === "ALREADY_EXISTS" || /already exists/i.test(msg)) {
      return { id: makeLocationDocId(cleanName), name: cleanName };
    }
    throw new Error(msg || `Location service failed (${response.status})`);
  }

  return responseJson?.result || { id: makeLocationDocId(cleanName), name: cleanName };
}

async function fetchCollectionList(db, pathSegments, includeCode = false) {
  const snapshot = await getDocs(collection(db, ...pathSegments));
  return snapshot.docs.map((item) => ({
    id: item.id,
    name: item.data()?.name || item.id,
    ...(includeCode ? { code: item.data()?.code || item.id } : {}),
  }));
}

async function resolveOrCreateMasterLevel({
  db,
  pathSegments,
  type,
  detectedName,
  parentPayload,
}) {
  let list = await fetchCollectionList(db, pathSegments);
  let matched = findMatchingLocationEntry(list, detectedName);

  if (!matched && detectedName) {
    try {
      await addLocationToMaster({
        type,
        name: detectedName,
        ...parentPayload,
      });
      list = await fetchCollectionList(db, pathSegments);
      matched = findMatchingLocationEntry(list, detectedName);
    } catch (err) {
      console.warn(`[locationService] Could not add ${type}:`, err?.message);
    }
  }

  return {
    name: matched?.name || detectedName,
    list,
  };
}

export async function syncDetectedHierarchyWithMaster({ db, detected }) {
  let countriesList = await fetchCollectionList(db, ["location_master"], true);
  let matchedCountry = findMatchingLocationEntry(
    countriesList,
    detected.country,
    detected.countryCode
  );

  if (!matchedCountry && detected.country) {
    try {
      await addLocationToMaster({ type: "Country", name: detected.country });
      countriesList = await fetchCollectionList(db, ["location_master"], true);
      matchedCountry = findMatchingLocationEntry(
        countriesList,
        detected.country,
        detected.countryCode
      );
    } catch (err) {
      console.warn("[locationService] Could not add Country:", err?.message);
    }
  }

  const resolvedCountry = matchedCountry?.name || detected.country;
  const resolvedCountryCode =
    matchedCountry?.id ||
    detected.countryCode ||
    makeLocationDocId(resolvedCountry);

  const stateRes = resolvedCountryCode
    ? await resolveOrCreateMasterLevel({
        db,
        pathSegments: ["location_master", resolvedCountryCode, "states"],
        type: "State",
        detectedName: detected.state,
        parentPayload: { countryCode: resolvedCountryCode },
      })
    : { name: detected.state, list: [] };

  const stateId = makeLocationDocId(stateRes.name);
  const districtRes =
    resolvedCountryCode && stateId
      ? await resolveOrCreateMasterLevel({
          db,
          pathSegments: [
            "location_master",
            resolvedCountryCode,
            "states",
            stateId,
            "districts",
          ],
          type: "District",
          detectedName: detected.district,
          parentPayload: {
            countryCode: resolvedCountryCode,
            state: stateRes.name,
          },
        })
      : { name: detected.district, list: [] };

  const districtId = makeLocationDocId(districtRes.name);
  const cityRes =
    resolvedCountryCode && stateId && districtId
      ? await resolveOrCreateMasterLevel({
          db,
          pathSegments: [
            "location_master",
            resolvedCountryCode,
            "states",
            stateId,
            "districts",
            districtId,
            "cities",
          ],
          type: "City",
          detectedName: detected.city,
          parentPayload: {
            countryCode: resolvedCountryCode,
            state: stateRes.name,
            district: districtRes.name,
          },
        })
      : { name: detected.city, list: [] };

  const cityId = makeLocationDocId(cityRes.name);
  const areaRes =
    resolvedCountryCode && stateId && districtId && cityId
      ? await resolveOrCreateMasterLevel({
          db,
          pathSegments: [
            "location_master",
            resolvedCountryCode,
            "states",
            stateId,
            "districts",
            districtId,
            "cities",
            cityId,
            "areas",
          ],
          type: "Area",
          detectedName: detected.area,
          parentPayload: {
            countryCode: resolvedCountryCode,
            state: stateRes.name,
            district: districtRes.name,
            city: cityRes.name,
          },
        })
      : { name: detected.area, list: [] };

  const mergedAreas = [...areaRes.list];
  if (Array.isArray(detected.suggestedAreas)) {
    const existingKeys = new Set(mergedAreas.map((a) => normalizeLocationKey(a.name)));
    for (const sName of detected.suggestedAreas) {
      const sKey = normalizeLocationKey(sName);
      if (sKey && !existingKeys.has(sKey) && !isSameLocation(sName, cityRes.name)) {
        existingKeys.add(sKey);
        mergedAreas.push({ id: makeLocationDocId(sName), name: sName });
      }
    }
  }

  return {
    country: resolvedCountry,
    countryCode: resolvedCountryCode,
    state: stateRes.name,
    district: districtRes.name,
    city: cityRes.name,
    area: areaRes.name || "",
    countries: countriesList,
    states: stateRes.list,
    districts: districtRes.list,
    cities: cityRes.list,
    areas: mergedAreas,
  };
}
