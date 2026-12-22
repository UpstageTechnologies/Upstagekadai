import { NativeModules } from "react-native";
import {
  makeLocationDocId,
  normalizeLocationKey,
  findMatchingLocationEntry,
  parseNominatimAddress,
  parseBigDataCloudAddress,
  reverseGeocodeCoordinates,
  syncDetectedHierarchyWithMaster,
} from "../src/services/locationService";

const mockGetDocs = jest.fn();
const mockCollection = jest.fn((_db, ...segments) => segments.join("/"));

jest.mock("react-native", () => ({
  NativeModules: {
    LocationGeocoder: null,
  },
}));

jest.mock("firebase/firestore", () => ({
  collection: (...args) => mockCollection(...args),
  getDocs: (...args) => mockGetDocs(...args),
}));

describe("Location Auto-Detect & Master Sync Service", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    NativeModules.LocationGeocoder = null;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  test("reverseGeocodeCoordinates resolves Virudhunagar district, Sattur city, and street+locality area when Android Geocoder omits subAdminArea", async () => {
    NativeModules.LocationGeocoder = {
      reverseGeocode: jest.fn().mockResolvedValue({
        country: "India",
        countryCode: "IN",
        state: "Tamil Nadu",
        district: "",
        city: "Chathirapatti",
        area: "North Street",
        thoroughfare: "North Street",
        subLocality: "",
        postalCode: "626203",
      }),
    };
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          display_name: "Chathirapatti, Sattur, Virudhunagar, Tamil Nadu, 626203, India",
          address: {
            village: "Chathirapatti",
            town: "Sattur",
            county: "Sattur",
            state_district: "Virudhunagar",
            state: "Tamil Nadu",
            postcode: "626203",
            country: "India",
            country_code: "in",
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ([
          {
            Status: "Success",
            PostOffice: [
              { Name: "Sattur", District: "Virudhunagar", Block: "Sattur" },
              { Name: "Mettamalai", District: "Virudhunagar", Block: "Sattur" },
            ],
          },
        ]),
      });

    const result = await reverseGeocodeCoordinates(9.3547, 77.9195);
    expect(result).toMatchObject({
      country: "India",
      countryCode: "IN",
      state: "Tamil Nadu",
      district: "Virudhunagar",
      city: "Sattur",
      area: "North Street, Chathirapatti",
    });
  });

  test("reverseGeocodeCoordinates enriches area from Photon when Nominatim lacks suburb (Sattur town case)", async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          display_name: "Sattur, Virudhunagar, Tamil Nadu, 626203, India",
          address: {
            town: "Sattur",
            county: "Sattur",
            state_district: "Virudhunagar",
            state: "Tamil Nadu",
            postcode: "626203",
            country: "India",
            country_code: "in",
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ([
          {
            Status: "Success",
            PostOffice: [
              { Name: "Sattur", District: "Virudhunagar", Block: "Sattur" },
              { Name: "Mettamalai", District: "Virudhunagar", Block: "Sattur" },
            ],
          },
        ]),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          features: [
            {
              properties: {
                street: "Railway Feeder Road",
                city: "Sattur",
                state: "Tamil Nadu",
                country: "India",
              },
            },
          ],
        }),
      });

    const result = await reverseGeocodeCoordinates(9.3547, 77.9195);
    expect(result.district).toBe("Virudhunagar");
    expect(result.city).toBe("Sattur");
    expect(result.area).toBe("Railway Feeder Road");
    expect(result.suggestedAreas).toEqual(["Sattur", "Mettamalai"]);
  });

  test("parseNominatimAddress extracts Country, State, District, City, and Area cleanly", () => {
    const parsed = parseNominatimAddress({
      display_name: "Guindy, Chennai, Tamil Nadu, 600032, India",
      address: {
        suburb: "Guindy",
        city: "Chennai",
        state_district: "Chennai District",
        state: "Tamil Nadu",
        postcode: "600032",
        country: "India",
        country_code: "in",
      },
    });

    expect(parsed).toMatchObject({
      country: "India",
      countryCode: "IN",
      state: "Tamil Nadu",
      district: "Chennai",
      city: "Chennai",
      area: "Guindy",
      postalCode: "600032",
    });
  });

  test("parseBigDataCloudAddress extracts fallback hierarchy", () => {
    const parsed = parseBigDataCloudAddress({
      countryName: "India",
      countryCode: "IN",
      principalSubdivision: "Tamil Nadu",
      city: "Chennai",
      locality: "Guindy",
      localityInfo: {
        administrative: [
          { name: "India", adminLevel: 2 },
          { name: "Tamil Nadu", adminLevel: 4 },
          { name: "Chennai District", adminLevel: 5 },
        ],
      },
    });

    expect(parsed).toMatchObject({
      country: "India",
      countryCode: "IN",
      state: "Tamil Nadu",
      district: "Chennai",
      city: "Chennai",
      area: "Guindy",
    });
  });

  test("findMatchingLocationEntry normalizes spacing and District suffix", () => {
    expect(makeLocationDocId("Tamil Nadu")).toBe("tamil-nadu");
    expect(normalizeLocationKey("Tamil Nadu")).toBe("tamilnadu");

    const countries = [{ id: "IN", name: "India", code: "IN" }];
    expect(findMatchingLocationEntry(countries, "India", "IN")).toEqual(countries[0]);

    const states = [{ id: "tamilnadu", name: "Tamilnadu" }];
    expect(findMatchingLocationEntry(states, "Tamil Nadu")).toEqual(states[0]);

    const districts = [{ id: "chennai", name: "Chennai" }];
    expect(findMatchingLocationEntry(districts, "Chennai District")).toEqual(districts[0]);
  });

  test("reverseGeocodeCoordinates falls back to BigDataCloud if Nominatim fails", async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValueOnce(new Error("Nominatim timeout"))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          countryName: "India",
          countryCode: "IN",
          principalSubdivision: "Tamil Nadu",
          city: "Chennai",
          locality: "Adyar",
          localityInfo: {
            administrative: [{ name: "Chennai District", adminLevel: 5 }],
          },
        }),
      });

    const result = await reverseGeocodeCoordinates(13.0012, 80.2565);
    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({
      country: "India",
      countryCode: "IN",
      state: "Tamil Nadu",
      district: "Chennai",
      city: "Chennai",
      area: "Adyar",
    });
  });

  test("syncDetectedHierarchyWithMaster reuses existing Country/State and creates missing District/City/Area", async () => {
    const store = {
      location_master: [{ id: "IN", name: "India", code: "IN" }],
      "location_master/IN/states": [{ id: "tamilnadu", name: "Tamilnadu" }],
      "location_master/IN/states/tamilnadu/districts": [],
      "location_master/IN/states/tamilnadu/districts/chennai/cities": [],
      "location_master/IN/states/tamilnadu/districts/chennai/cities/chennai/areas": [],
    };

    mockGetDocs.mockImplementation(async (colPath) => ({
      docs: (store[colPath] || []).map((entry) => ({
        id: entry.id,
        data: () => ({ name: entry.name, ...(entry.code ? { code: entry.code } : {}) }),
      })),
    }));

    global.fetch = jest.fn(async (_url, options) => {
      const body = JSON.parse(options.body).data;
      const id = makeLocationDocId(body.name);
      if (body.type === "District") {
        store["location_master/IN/states/tamilnadu/districts"].push({ id, name: body.name });
      } else if (body.type === "City") {
        store["location_master/IN/states/tamilnadu/districts/chennai/cities"].push({
          id,
          name: body.name,
        });
      } else if (body.type === "Area") {
        store["location_master/IN/states/tamilnadu/districts/chennai/cities/chennai/areas"].push({
          id,
          name: body.name,
        });
      }
      return {
        ok: true,
        text: async () => JSON.stringify({ result: { id, name: body.name } }),
      };
    });

    const result = await syncDetectedHierarchyWithMaster({
      db: {},
      detected: {
        country: "India",
        countryCode: "IN",
        state: "Tamil Nadu",
        district: "Chennai",
        city: "Chennai",
        area: "Guindy",
      },
    });

    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({
      country: "India",
      countryCode: "IN",
      state: "Tamilnadu",
      district: "Chennai",
      city: "Chennai",
      area: "Guindy",
    });
    expect(result.areas).toEqual([{ id: "guindy", name: "Guindy" }]);
  });
});
