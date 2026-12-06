(() => {
  "use strict";

  const tripColors = Object.freeze(["#ab5140", "#49796d", "#aa713c"]);
  const databaseName = "travel-journal-atlas";
  const dateFormatter = new Intl.DateTimeFormat("zh-CN", {
    year: "numeric", month: "long", day: "numeric", timeZone: "UTC",
  });
  let opening;

  function removeDemoRecords(transaction) {
    const trips = transaction.objectStore("trips");
    const places = transaction.objectStore("places");
    const readTrips = trips.getAll();
    readTrips.onsuccess = () => {
      const removed = new Set();
      for (const trip of readTrips.result) {
        if (trip.demo !== true) continue;
        trips.delete(trip.id);
        removed.add(trip.id);
      }
      const readPlaces = places.getAll();
      readPlaces.onsuccess = () => {
        for (const place of readPlaces.result) {
          if (place.demo === true && place.createdAt === place.updatedAt) {
            places.delete(place.id);
          } else if (place.demo === true || removed.has(place.tripId)) {
            delete place.demo;
            if (removed.has(place.tripId)) place.tripId = null;
            places.put(place);
          }
        }
      };
    };
  }

  function openDatabase() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = indexedDB.open(databaseName, 2);
        request.onupgradeneeded = ({ oldVersion }) => {
          if (oldVersion === 0) {
            request.result.createObjectStore("trips", { keyPath: "id" });
            request.result.createObjectStore("places", { keyPath: "id" });
          } else {
            removeDemoRecords(request.transaction);
          }
        };
        request.onsuccess = () => {
          const database = request.result;
          database.onversionchange = () => {
            database.close();
            opening = undefined;
          };
          database.onclose = () => { opening = undefined; };
          resolve(database);
        };
        request.onerror = () => reject(request.error);
      }).catch(error => {
        opening = undefined;
        throw error;
      });
    }
    return opening;
  }

  function resultOf(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function completed(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error || new Error("足迹没有保存成功，请重试。"));
    });
  }

  function newId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function text(value) {
    return String(value ?? "").trim();
  }

  async function listAtlas() {
    const database = await openDatabase();
    const transaction = database.transaction(["trips", "places"], "readonly");
    const [trips, records] = await Promise.all([
      resultOf(transaction.objectStore("trips").getAll()),
      resultOf(transaction.objectStore("places").getAll()),
    ]);
    const places = records.flatMap(record => record.hiddenFootprint
      ? record.previous ? [record.previous] : [] : [record]);
    const hiddenFootprints = records.filter(record => record.hiddenFootprint).map(record => record.id);
    return { trips, places, hiddenFootprints };
  }

  async function listTrips() {
    const database = await openDatabase();
    return resultOf(database.transaction("trips", "readonly").objectStore("trips").getAll());
  }

  async function createTrip(input) {
    const name = text(input.name);
    if (!name) throw new Error("请填写旅行名称。");
    const color = /^#[0-9a-f]{6}$/i.test(input.color) ? input.color : null;
    const trip = { id: newId(), name, color, createdAt: new Date().toISOString() };
    const database = await openDatabase();
    const transaction = database.transaction("trips", "readwrite");
    const store = transaction.objectStore("trips");
    const count = store.count();
    count.onsuccess = () => {
      trip.color ||= tripColors[count.result % tripColors.length];
      store.add(trip);
    };
    await completed(transaction);
    return trip;
  }

  function parseDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(value + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
  }

  function formatDate(value) {
    const date = parseDate(value);
    return date ? dateFormatter.format(date) : "日期未记";
  }

  async function savePlace(input) {
    const { id } = input;
    const tripId = input.tripId || null;
    const name = text(input.name);
    const country = text(input.country);
    const date = text(input.date);
    const lat = text(input.lat) ? Number(input.lat) : NaN;
    const lng = text(input.lng) ? Number(input.lng) : NaN;
    if (!name || !country) throw new Error("请填写地点与国家或地区。");
    if (!parseDate(date)) throw new Error("请选择有效的到访日期。");
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) {
      throw new Error("请在地图上选择有效的地点。");
    }
    if (!tripId && !id) throw new Error("请选择这段足迹所在的旅行。");

    const now = new Date().toISOString();
    const place = {
      id: id || newId(), tripId, name, country, date, lat, lng,
      title: text(input.title) || name,
      story: text(input.story),
      updatedAt: now,
    };
    const database = await openDatabase();
    const transaction = database.transaction(["trips", "places"], "readwrite");
    const places = transaction.objectStore("places");
    let validationError;
    let saved;

    const persist = () => {
      if (!id) {
        saved = { ...place, createdAt: now, photo: text(input.photo) };
        places.add(saved);
        return;
      }

      const existing = places.get(id);
      existing.onsuccess = () => {
        if (!existing.result) {
          validationError = new Error("这段足迹已被删除。");
          transaction.abort();
          return;
        }
        saved = { ...existing.result, ...place };
        if (input.photo !== undefined) saved.photo = text(input.photo);
        if (saved.name !== existing.result.name) delete saved.nameEn;
        places.put(saved);
      };
    };
    if (tripId) {
      const trip = transaction.objectStore("trips").get(tripId);
      trip.onsuccess = () => {
        if (trip.result) persist();
        else {
          validationError = new Error("找不到所选旅行。");
          transaction.abort();
        }
      };
    } else persist();
    try {
      await completed(transaction);
    } catch (error) {
      throw validationError || error;
    }
    return saved;
  }

  async function deletePlace(id, keepFootprintHidden = false) {
    const database = await openDatabase();
    const transaction = database.transaction("places", "readwrite");
    const places = transaction.objectStore("places");
    if (keepFootprintHidden) {
      const request = places.get(id);
      request.onsuccess = () => {
        const previous = request.result?.hiddenFootprint ? request.result.previous : request.result;
        places.put({id, hiddenFootprint:true, previous:previous ?? null});
      };
    } else places.delete(id);
    await completed(transaction);
  }

  async function setFootprintsHidden(ids, hidden) {
    const database = await openDatabase();
    const transaction = database.transaction("places", "readwrite");
    const store = transaction.objectStore("places");
    for (const id of ids) {
      const request = store.get(id);
      request.onsuccess = () => {
        const current = request.result;
        if (hidden) {
          if (!current?.hiddenFootprint) store.put({id, hiddenFootprint:true, previous:current ?? null});
        } else if (current?.hiddenFootprint) {
          if (current.previous) store.put(current.previous);
          else store.delete(id);
        }
      };
    }
    await completed(transaction);
  }

  async function preparePhoto(file) {
    if (!file || !file.size) throw new Error("请选择一张图片。");
    const source = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = source;
      try {
        await image.decode();
      } catch {
        throw new Error("无法打开这张图片，请选择 JPEG、PNG 或 WebP 文件。");
      }
      const scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d", { alpha: false });
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.83);
    } finally {
      URL.revokeObjectURL(source);
    }
  }

  window.AtlasData = {
    tripColors, listAtlas, listTrips, createTrip,
    savePlace, deletePlace, setFootprintsHidden, preparePhoto, formatDate,
  };
})();
