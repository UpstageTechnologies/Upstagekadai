import {
  lookupProductByBarcode,
  parseBarcodeListHtml,
  parseUnitAndSizeHint,
  formatPredictedProductName,
} from "../src/services/barcodeLookupService";

describe("Multi-API Barcode Product Lookup Service", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test("Resolves food barcode from Open Food Facts with clean variant and images", async () => {
    global.fetch = jest.fn(async (url) => {
      if (url.includes("world.openfoodfacts.org/api/v2/product/8901491101837")) {
        return {
          ok: true,
          json: async () => ({
            status: 1,
            product: {
              product_name: "Kurkure",
              brands: "Kurkure",
              quantity: "78 g",
              image_front_url: "https://images.openfoodfacts.org/kurkure.jpg",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const res = await lookupProductByBarcode("8901491101837");
    expect(res.found).toBe(true);
    expect(res.name).toBe("Kurkure");
    expect(res.brand).toBe("Kurkure");
    expect(res.subName).toBe("78 g");
    expect(res.unitType).toBe("g");
    expect(res.size).toBe("78");
    expect(res.images).toEqual(["https://images.openfoodfacts.org/kurkure.jpg"]);
    expect(formatPredictedProductName(res.name, res.subName)).toBe("Kurkure (78 g)");
  });

  test("Resolves non-food retail barcode from Open Products Facts / Open Beauty Facts / UPCitemdb / Brocade", async () => {
    global.fetch = jest.fn(async (url) => {
      if (url.includes("world.openproductsfacts.org/api/v2/product/1234567890123")) {
        return {
          ok: true,
          json: async () => ({
            status: 1,
            product: {
              product_name: "Surf Excel Detergent",
              brands: "Surf Excel",
              quantity: "500 g",
              image_front_url: "http://example.com/surf.jpg",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const res = await lookupProductByBarcode("1234567890123");
    expect(res.found).toBe(true);
    expect(res.name).toBe("Surf Excel Detergent");
    expect(res.brand).toBe("Surf Excel");
    expect(res.images).toEqual(["https://example.com/surf.jpg"]);
  });

  test("Resolves Indian 890 barcode via Barcode List fallback and fetches product image", async () => {
    const sampleHtml = `
      <html>
        <head><title>RIN DETERGENT POWDER 1KG - Barcode: 8901030737084</title></head>
        <body>
          <table class="randomBarcodes">
            <tr class="even">
              <td>1</td>
              <td>8901030737084</td>
              <td>RIN DETERGENT POWDER 1KG</td>
              <td>1KG</td>
              <td>3</td>
            </tr>
          </table>
        </body>
      </html>
    `;

    global.fetch = jest.fn(async (url) => {
      if (url.includes("barcode-list.com")) {
        return { ok: true, text: async () => sampleHtml };
      }
      if (url.includes("world.openproductsfacts.org/cgi/search.pl")) {
        return {
          ok: true,
          json: async () => ({
            products: [
              {
                product_name: "Rin Detergent Powder",
                image_front_url: "https://cdn.example.com/rin.jpg",
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({ status: 0, items: [] }) };
    });

    const res = await lookupProductByBarcode("8901030737084");
    expect(res.found).toBe(true);
    expect(res.name).toBe("Rin Detergent Powder 1kg");
    expect(res.subName).toBe("1kg");
    expect(res.unitType).toBe("kg");
    expect(res.size).toBe("1");
    expect(res.images).toEqual(["https://cdn.example.com/rin.jpg"]);
    expect(formatPredictedProductName(res.name, res.subName)).toBe("Rin Detergent Powder 1kg");
  });

  test("Resolves ISBN book barcode via Google Books API", async () => {
    global.fetch = jest.fn(async (url) => {
      if (url.includes("googleapis.com/books")) {
        return {
          ok: true,
          json: async () => ({
            items: [
              {
                volumeInfo: {
                  title: "Clean Code",
                  publisher: "Prentice Hall",
                  subtitle: "A Handbook of Agile Software Craftsmanship",
                  imageLinks: { thumbnail: "http://books.google.com/cover.jpg" },
                },
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const res = await lookupProductByBarcode("9780132350884");
    expect(res.found).toBe(true);
    expect(res.name).toBe("Clean Code");
    expect(res.brand).toBe("Prentice Hall");
    expect(res.images).toEqual(["https://books.google.com/cover.jpg"]);
  });

  test("parseBarcodeListHtml ignores not-found pages cleanly", () => {
    const notFoundHtml = `<html><head><title>Search Results - Barcode List</title></head><body></body></html>`;
    expect(parseBarcodeListHtml(notFoundHtml, "0000000000000")).toBeNull();
  });

  test("parseUnitAndSizeHint extracts standard units accurately", () => {
    expect(parseUnitAndSizeHint("500 ml")).toEqual({ unitType: "ml", size: "500" });
    expect(parseUnitAndSizeHint("2.5 KG")).toEqual({ unitType: "kg", size: "2.5" });
    expect(parseUnitAndSizeHint("1 ltr")).toEqual({ unitType: "L", size: "1" });
    expect(parseUnitAndSizeHint("no unit here")).toEqual({ unitType: "", size: "" });
  });
});
