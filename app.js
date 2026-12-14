(() => {
  "use strict";

  const config = window.APP_CONFIG;
  const clientFactory = window.supabase && window.supabase.createClient;
  const ready = config && config.supabaseUrl && config.supabaseAnonKey &&
    !config.supabaseUrl.includes("YOUR-PROJECT") &&
    !config.supabaseAnonKey.includes("YOUR_SUPABASE");
  const db = ready && clientFactory
    ? clientFactory(config.supabaseUrl, config.supabaseAnonKey)
    : null;

  const state = {
    students: [], activities: [], holidays: [], recentScans: [], todayScans: [], metrics: new Map(),
    absenceDays: new Map(), absenceCacheKey: "", activityAttendance: new Map(),
    settings: null, todayCount: 0, normalTodayCount: 0, lateTodayCount: 0, earlyTodayCount: 0,
    presentTodayCount: 0, currentStudent: null, historyPage: 0, historyPageSize: 50,
    historyTotal: 0, historyRequest: 0, selectedMode: "admin", dashboardMonth: "",
    monthlyAttendance: null, reportAttendance: null, reportAttendanceRange: null,
    lookupStudentId: "", forecastRate: 50, dailyAttendance: null, attendanceTrend: null
  };
  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));
  const entryView = $("#entry-view");
  const loginView = $("#login-view");
  const kioskView = $("#kiosk-view");
  const appView = $("#app-view");
  const KIOSK_DEPARTURE_START_TIME = "13:00";
  let toastTimer;
  let kioskResetTimer;
  let kioskScanDebounceTimer;
  let kioskScanInProgress = false;
  const THEME_STORAGE_PREFIX = "activity-theme-v1:";
  const THEME_MODES = new Set(["light", "dark", "system"]);
  const THEME_PALETTES = new Set([
    "ocean", "royal", "emerald", "sunset", "crimson", "sakura",
    "sky", "golden", "coffee", "midnight", "mint", "lavender"
  ]);
  let themeSettings = { mode: "light", palette: "ocean" };
  let themeStorageUser = "guest";

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function showToast(message, isError) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.toggle("error", Boolean(isError));
    toast.classList.remove("hidden");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.add("hidden"), 4000);
  }

  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

  function updateThemeColor() {
    const root = document.documentElement;
    const dark = themeSettings.mode === "dark" || (themeSettings.mode === "system" && systemDark.matches);
    root.dataset.themeDark = String(dark);
    $('meta[name="theme-color"]').content = getComputedStyle(root)
      .getPropertyValue(dark ? "--surface" : "--theme-accent").trim();
  }

  function applyThemeSettings(save) {
    const root = document.documentElement;
    root.dataset.themeMode = themeSettings.mode;
    root.dataset.themePalette = themeSettings.palette;
    updateThemeColor();
    $("#theme-storage-status").textContent = "บันทึกในอุปกรณ์นี้ และแยกตามบัญชีผู้ใช้";
    $$("[data-theme-mode-choice]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.themeModeChoice === themeSettings.mode));
    });
    $$("[data-theme-palette-choice]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.themePaletteChoice === themeSettings.palette));
    });
    if (!save) return;
    try {
      window.localStorage.setItem(
        `${THEME_STORAGE_PREFIX}${themeStorageUser}`,
        JSON.stringify(themeSettings)
      );
    } catch (error) {
      $("#theme-storage-status").textContent = "บันทึกไม่ได้ ธีมนี้จะใช้ได้จนกว่าจะโหลดหน้าใหม่";
    }
  }

  function loadThemeSettings(user) {
    themeStorageUser = user?.id ? `user:${user.id}` : "guest";
    themeSettings = { mode: "light", palette: "ocean" };
    try {
      const saved = window.localStorage.getItem(`${THEME_STORAGE_PREFIX}${themeStorageUser}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (THEME_MODES.has(parsed.mode) && THEME_PALETTES.has(parsed.palette)) {
          themeSettings = { mode: parsed.mode, palette: parsed.palette };
        } else {
          console.warn("Ignoring invalid saved theme settings.");
        }
      }
    } catch (error) {
      console.error("Could not load saved theme settings.", error);
      showToast(`อ่านค่าธีมที่บันทึกไว้ไม่สำเร็จ: ${error.message}`, true);
    }
    applyThemeSettings(false);
  }

  function setThemePanelOpen(isOpen) {
    const panel = $("#theme-panel");
    const backdrop = $("#theme-backdrop");
    $(".topbar").inert = isOpen;
    $("main").inert = isOpen;
    document.body.classList.toggle("theme-open", isOpen);
    if (!isOpen) {
      const target = document.body.classList.contains("kiosk-mode") ? $("#kiosk-card-input") : $("#theme-open");
      target.focus({ preventScroll: true });
    }
    panel.classList.toggle("is-open", isOpen);
    panel.setAttribute("aria-hidden", String(!isOpen));
    panel.inert = !isOpen;
    backdrop.classList.toggle("is-visible", isOpen);
    $("#theme-open").setAttribute("aria-expanded", String(isOpen));
    if (isOpen) $("#theme-close").focus();
  }

  function attachThemeEvents() {
    systemDark.addEventListener("change", updateThemeColor);
    $("#theme-open").addEventListener("click", () => setThemePanelOpen(true));
    $("#theme-close").addEventListener("click", () => setThemePanelOpen(false));
    $("#theme-backdrop").addEventListener("click", () => setThemePanelOpen(false));
    $("#theme-reset").addEventListener("click", () => {
      themeSettings = { mode: "light", palette: "ocean" };
      applyThemeSettings(true);
    });
    $$("[data-theme-mode-choice]").forEach((button) => button.addEventListener("click", () => {
      themeSettings.mode = button.dataset.themeModeChoice;
      applyThemeSettings(true);
    }));
    $$("[data-theme-palette-choice]").forEach((button) => button.addEventListener("click", () => {
      themeSettings.palette = button.dataset.themePaletteChoice;
      applyThemeSettings(true);
    }));
    $("#theme-panel").addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setThemePanelOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from($("#theme-panel").querySelectorAll("button:not(:disabled)"));
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
  }

  const circle = "M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0";
  const clockIcon = circle + " M12 6v6l4 2";
  const kioskFeedback = {
    ready: ["ready", "แตะบัตรนักเรียน", ""],
    checking: ["ready", "กำลังตรวจสอบบัตร", ""],
    arrival: ["success", "บันทึกเข้าสำเร็จ", "M4 12l5 5L20 6", "มาปกติ · บันทึกเวลาเข้าแล้ว"],
    departure: ["success", "บันทึกออกสำเร็จ", "M10 4H4v16h6 M9 12h12m-5-5 5 5-5 5", "ออกตามเวลา · บันทึกเวลาออกแล้ว"],
    late: ["caution", "มาสาย", clockIcon, "มาสาย · บันทึกเวลาเข้าแล้ว"],
    early: ["caution", "ออกก่อนเวลา", clockIcon, "ออกก่อนเวลา · บันทึกเวลาออกแล้ว"],
    complete: ["complete", "บันทึกครบแล้ว", circle + " M7 12l3 3 7-7", "วันนี้บันทึกเวลาเข้าและออกครบแล้ว"],
    duplicate: ["warning", "แตะบัตรซ้ำ", "M3 11a9 9 0 1 1 2 7 M3 5v6h6 M12 7v5l3 2", "รายการนี้บันทึกแล้ววันนี้"],
    tooSoon: ["warning", "แตะบัตรซ้ำ", clockIcon, "บันทึกเวลาเข้าแล้ว แตะออกได้ตั้งแต่ 13:00 น."],
    unknown: ["error", "ไม่พบบัตรในระบบ", circle + " M9 9l6 6m0-6-6 6", "ไม่พบรหัสบัตรนี้ในรายชื่อนักเรียน"],
    inactive: ["error", "บัตรถูกปิดใช้งาน", circle + " M5 5l14 14", "กรุณาติดต่อเจ้าหน้าที่"],
    error: ["error", "เกิดข้อผิดพลาด", circle + " M12 7v6m0 4v-.1", "บันทึกไม่สำเร็จ กรุณาลองอีกครั้ง"]
  };

  function setScanResult(message, kind, selector, feedback = "ready") {
    const result = $(selector || "#scan-result");
    if (result.id === "kiosk-scan-result") {
      const [signal, title, icon, detail] = kioskFeedback[feedback];
      $(".kiosk-panel").dataset.signal = signal;
      $("#kiosk-scan-title").textContent = title;
      $("#kiosk-signal-icon").setAttribute("d", icon);
      $("#kiosk-scan-instruction").hidden = feedback !== "ready";
      message = detail || message;
      kind = signal === "caution" ? "warning" : signal;
    }
    result.textContent = message;
    result.className = `scan-result${kind ? ` ${kind}` : ""}`;
  }

  function todayKey(date) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function calendarKey(date) {
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
  }

  function dateLabel(value) {
    if (!value) return "—";
    return new Date(`${value}T00:00:00Z`).toLocaleDateString("th-TH", {
      timeZone: "UTC", year: "numeric", month: "short", day: "numeric"
    });
  }

  function dateTimeLabel(value) {
    return new Date(value).toLocaleString("th-TH", {
      timeZone: "Asia/Bangkok", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
    });
  }

  function localTime(date) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.hour}:${values.minute}`;
  }

  function displayTime(date) {
    return new Intl.DateTimeFormat("th-TH", {
      timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    }).format(date);
  }

  function scanStatusLabel(scan) {
    if (scan.scan_type === "departure") return scan.status === "early" ? "ออกก่อนเวลา" : "ออกตามเวลา";
    return scan.status === "normal" ? "ปกติ" : "สาย";
  }

  function summarizeToday(scans) {
    const arrivals = new Map();
    const departures = new Map();
    scans.forEach((scan) => {
      if (scan.scan_type === "departure") {
        if (!departures.has(scan.student_id) || scan.status === "early") departures.set(scan.student_id, scan);
      } else {
        const existing = arrivals.get(scan.student_id);
        if (!existing || scan.status === "normal") {
          arrivals.set(scan.student_id, { ...scan, status: scan.status === "normal" || existing?.status === "normal" ? "normal" : "late" });
        }
      }
    });
    const arrivalRecords = Array.from(arrivals.values());
    const departureRecords = Array.from(departures.values());
    return {
      arrivals: arrivalRecords.length,
      normal: arrivalRecords.filter((scan) => scan.status === "normal").length,
      late: arrivalRecords.filter((scan) => scan.status === "late").length,
      early: departureRecords.filter((scan) => scan.status === "early").length,
      present: arrivalRecords.length
    };
  }

  const kioskDateFormat = new Intl.DateTimeFormat("th-TH-u-ca-buddhist", {
    timeZone: "Asia/Bangkok", weekday: "long", year: "numeric", month: "long", day: "numeric"
  });

  function renderKioskPeriod(time) {
    const cutoff = state.settings?.cutoff_time?.slice(0, 5);
    if (!cutoff) return;
    const [period, title, detail] = time >= KIOSK_DEPARTURE_START_TIME
      ? ["departure", "เปิดรับลงเวลาออก", "สำหรับผู้ที่ลงเวลาเข้าแล้ว"]
      : time <= cutoff
        ? ["normal", "ช่วงเวลามาปกติ", `ลงเวลาเข้าไม่เกิน ${cutoff} น.`]
        : ["late", "ช่วงเวลามาสาย", `ลงเวลาเข้าหลัง ${cutoff} น.`];
    const panel = $(".kiosk-period");
    if (panel.dataset.period === period && $("#kiosk-period-detail").textContent === detail) return;
    panel.dataset.period = period;
    $("#kiosk-period-title").textContent = title;
    $("#kiosk-period-detail").textContent = detail;
  }

  function renderKioskRate() {
    const arrivals = new Set(state.todayScans.filter(scan => scan.scan_type === "arrival").map(scan => scan.student_id));
    const active = state.students.filter(student => student.active);
    const count = active.filter(student => arrivals.has(student.student_id)).length;
    const percent = active.length ? count * 100 / active.length : 0;
    $("#kiosk-rate-value").textContent = active.length ? `${percent.toFixed(1)}%` : "—";
    $("#kiosk-rate-fill").style.width = `${percent}%`;
    $("#kiosk-rate-count").textContent = active.length
      ? `มาเรียนแล้ว ${count.toLocaleString("th-TH")} จาก ${active.length.toLocaleString("th-TH")} คน`
      : "ไม่มีนักเรียนที่เปิดใช้งาน";
  }

  function updateKioskClock() {
    const now = new Date();
    $("#kiosk-clock").textContent = displayTime(now);
    if (state.selectedMode === "scanner") renderKioskPeriod(localTime(now));
    const date = kioskDateFormat.format(now);
    if ($("#kiosk-present-date").textContent !== date) {
      $("#kiosk-present-date").textContent = date;
      $(".kiosk-date-chip").dateTime = todayKey(now);
    }
  }

  async function loadTodayScans(today) {
    const scans = [];
    const pageSize = 1000;
    for (let offset = 0; ; offset += pageSize) {
      const page = requireSuccess(await db.from("scans")
        .select("student_id,activity_id,scan_type,status,scanned_at")
        .eq("scan_date", today)
        .order("scanned_at")
        .range(offset, offset + pageSize - 1)) || [];
      scans.push(...page);
      if (page.length < pageSize) return scans;
    }
  }

  async function loadArrivalScans(from, to, onlyActivities) {
    if (!from || !to || from > to) return [];
    const scans = [];
    const pageSize = 1000;
    for (let offset = 0; ; offset += pageSize) {
      let query = db.from("scans").select("student_id,activity_id,scan_date,status,scan_type,scanned_at")
        .eq("scan_type", "arrival").gte("scan_date", from).lte("scan_date", to)
        .order("scan_date").order("id");
      if (onlyActivities) query = query.not("activity_id", "is", null);
      const page = requireSuccess(await query.range(offset, offset + pageSize - 1)) || [];
      scans.push(...page);
      if (page.length < pageSize) return scans;
    }
  }

  function yesterdayKey() {
    const yesterday = new Date(`${todayKey(new Date())}T00:00:00Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    return calendarKey(yesterday);
  }

  function isScheduledDate(date) {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    return (state.settings.weekdays || []).includes(weekday) &&
      !state.holidays.some((holiday) => holiday.holiday_date === date);
  }

  function attendanceRollup(scans, students, from, to) {
    const activeStudents = students.filter((student) => student.active);
    const activeIds = new Set(activeStudents.map((student) => student.student_id));
    const absenceEnd = [to, yesterdayKey(), state.settings.period_end].sort()[0];
    const expectedDays = from <= absenceEnd
      ? scheduledDaysBetween(from > state.settings.period_start ? from : state.settings.period_start, absenceEnd)
      : 0;
    const daily = new Map();
    scans.forEach((scan) => {
      if (!activeIds.has(scan.student_id) || scan.scan_date < from || scan.scan_date > to ||
        scan.scan_date < state.settings.period_start || scan.scan_date > state.settings.period_end ||
        !isScheduledDate(scan.scan_date)) return;
      const key = `${scan.student_id}\u0000${scan.scan_date}`;
      const existing = daily.get(key);
      if (!existing || scan.status === "normal") daily.set(key, {
        student_id: scan.student_id,
        scan_date: scan.scan_date,
        normal: scan.status === "normal" || Boolean(existing?.normal)
      });
    });
    const historicalPresent = new Map();
    const perStudent = new Map(activeStudents.map((student) => [student.student_id, {
      normal: 0, late: 0, present: 0, absent: expectedDays
    }]));
    daily.forEach((record) => {
      const counts = perStudent.get(record.student_id);
      if (!counts) return;
      counts.present += 1;
      if (record.normal) counts.normal += 1;
      else counts.late += 1;
      if (record.scan_date <= absenceEnd) {
        historicalPresent.set(record.student_id, (historicalPresent.get(record.student_id) || 0) + 1);
      }
    });
    perStudent.forEach((counts, studentId) => {
      counts.absent = Math.max(0, expectedDays - (historicalPresent.get(studentId) || 0));
    });
    const totals = Array.from(perStudent.values()).reduce((result, counts) => ({
      normal: result.normal + counts.normal,
      late: result.late + counts.late,
      present: result.present + counts.present,
      absent: result.absent + counts.absent
    }), { normal: 0, late: 0, present: 0, absent: 0 });
    return { students: activeStudents.length, expectedDays, perStudent, ...totals };
  }

  async function loadDashboardMonth(month) {
    if (!month || !/^\d{4}-\d{2}$/.test(month)) return;
    state.dashboardMonth = month;
    $("#dashboard-month").value = month;
    $("#kiosk-dashboard-month").value = month;
    const first = `${month}-01`;
    const lastDate = new Date(`${first}T00:00:00Z`);
    lastDate.setUTCMonth(lastDate.getUTCMonth() + 1);
    lastDate.setUTCDate(0);
    const last = calendarKey(lastDate);
    const from = first > state.settings.period_start ? first : state.settings.period_start;
    const to = [last, todayKey(new Date()), state.settings.period_end].sort()[0];
    const scans = await loadArrivalScans(from, to, false);
    state.monthlyAttendance = attendanceRollup(scans, state.students, from, to);
    renderStats();
  }

  function initializeAttendanceTrendFilters() {
    const today = todayKey(new Date());
    const end = today < state.settings.period_start ? state.settings.period_start
      : today < state.settings.period_end ? today : state.settings.period_end;
    const monthStart = `${end.slice(0, 7)}-01`;
    const start = monthStart > state.settings.period_start ? monthStart : state.settings.period_start;
    $$("[data-attendance-trend]").forEach((panel) => {
      if (!panel.querySelector(".attendance-trend-from").value) {
        panel.querySelector(".attendance-trend-from").value = start;
      }
      if (!panel.querySelector(".attendance-trend-to").value) {
        panel.querySelector(".attendance-trend-to").value = end;
      }
    });
  }

  function attendanceTrendSeries(scans, from, to) {
    const activeStudents = state.students.filter((student) => student.active);
    const activeIds = new Set(activeStudents.map((student) => student.student_id));
    const arrivalsByDate = new Map();
    scans.forEach((scan) => {
      if (!activeIds.has(scan.student_id) || scan.scan_date < from || scan.scan_date > to ||
        !isScheduledDate(scan.scan_date)) return;
      if (!arrivalsByDate.has(scan.scan_date)) arrivalsByDate.set(scan.scan_date, new Map());
      const studentsForDate = arrivalsByDate.get(scan.scan_date);
      studentsForDate.set(scan.student_id, Boolean(studentsForDate.get(scan.student_id)) || scan.status === "normal");
    });

    const today = todayKey(new Date());
    const days = [];
    const cursor = new Date(`${from}T00:00:00Z`);
    while (calendarKey(cursor) <= to) {
      const date = calendarKey(cursor);
      if (isScheduledDate(date)) {
        const present = arrivalsByDate.get(date) || new Map();
        const normal = Array.from(present.values()).filter(Boolean).length;
        const late = present.size - normal;
        days.push({
          date,
          normal,
          late,
          absent: date < today ? Math.max(0, activeStudents.length - present.size) : 0
        });
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return days;
  }

  async function loadAttendanceTrend(sourcePanel) {
    const panel = sourcePanel || $("[data-attendance-trend]");
    const requestedFrom = panel.querySelector(".attendance-trend-from").value;
    const requestedTo = panel.querySelector(".attendance-trend-to").value;
    if (!requestedFrom || !requestedTo || requestedFrom > requestedTo) {
      throw new Error("ช่วงวันที่สถิติรายวันไม่ถูกต้อง");
    }
    $$("[data-attendance-trend]").forEach((item) => {
      item.querySelector(".attendance-trend-from").value = requestedFrom;
      item.querySelector(".attendance-trend-to").value = requestedTo;
    });

    const today = todayKey(new Date());
    const from = requestedFrom > state.settings.period_start ? requestedFrom : state.settings.period_start;
    const to = [requestedTo, today, state.settings.period_end].sort()[0];
    if (from > to) {
      state.attendanceTrend = { from: requestedFrom, to: requestedTo, days: [] };
    } else {
      const scans = await loadArrivalScans(from, to, false);
      state.attendanceTrend = {
        from,
        to,
        days: attendanceTrendSeries(scans, from, to)
      };
    }
    renderAttendanceTrend();
  }

  function attendanceTrendDateLabel(value) {
    return new Date(`${value}T00:00:00Z`).toLocaleDateString("th-TH", {
      timeZone: "UTC", day: "numeric", month: "short"
    });
  }

  function renderAttendanceTrend(onlyPanel = null) {
    const report = state.attendanceTrend;
    if (!report) return;
    const totals = report.days.reduce((result, day) => ({
      normal: result.normal + day.normal,
      late: result.late + day.late,
      absent: result.absent + day.absent
    }), { normal: 0, late: 0, absent: 0 });
    const panels = onlyPanel ? [onlyPanel] : $$("[data-attendance-trend]");
    panels.forEach((panel) => {
      panel.querySelector('[data-trend-total="days"]').textContent = report.days.length;
      panel.querySelector('[data-trend-total="normal"]').textContent = totals.normal;
      panel.querySelector('[data-trend-total="late"]').textContent = totals.late;
      panel.querySelector('[data-trend-total="absent"]').textContent = totals.absent;
      panel.querySelector("[data-trend-note]").textContent = report.days.length
        ? `ข้อมูล ${dateLabel(report.from)} ถึง ${dateLabel(report.to)} · แสดงเฉพาะวันทำการ · วันขาดนับถึงวันทำการก่อนหน้าเพื่อไม่ตัดสินว่าวันนี้ขาดก่อนสิ้นวัน`
        : "ไม่มีวันทำการในช่วงวันที่ที่เลือก หรือช่วงวันที่ยังไม่อยู่ในภาคเรียน";

      const plot = panel.querySelector("[data-trend-plot]");
      if (!report.days.length) {
        plot.innerHTML = '<p class="attendance-trend-empty">ไม่มีข้อมูลวันทำการในช่วงนี้</p>';
        return;
      }

      const isKioskChart = panel.classList.contains("kiosk-attendance-trend");
      if (!isKioskChart && !plot.clientWidth) return;
      const width = isKioskChart
        ? Math.max(260, Math.round(plot.clientWidth || window.innerWidth * 0.4) - 2)
        : Math.max(plot.clientWidth, report.days.length * 6 + 70);
      const height = isKioskChart ? Math.max(96, plot.clientHeight - 1) : plot.clientHeight;
      const left = 42;
      const right = isKioskChart ? 26 : 28;
      const top = 9;
      const bottom = 24;
      const plotWidth = width - left - right;
      const plotHeight = height - top - bottom;
      const baseline = top + plotHeight;
      const maxValue = Math.max(1, state.students.filter((student) => student.active).length);
      const grid = [];
      const tickValues = new Set();
      const ticks = plotHeight < 84 ? 2 : 4;
      for (let tickIndex = 0; tickIndex <= ticks; tickIndex += 1) {
        const value = Math.round(maxValue * tickIndex / ticks);
        if (tickValues.has(value)) continue;
        tickValues.add(value);
        const y = baseline - value / maxValue * plotHeight;
        grid.push(`<line class="attendance-trend-gridline" x1="${left}" y1="${y}" x2="${width - right}" y2="${y}"></line><text class="attendance-trend-axis-label" x="${left - 8}" y="${y + 3}" text-anchor="end">${value}</text>`);
      }
      const slotWidth = plotWidth / report.days.length;
      const barWidth = Math.min(isKioskChart ? 28 : 56, slotWidth * 0.72);
      const labelEvery = Math.max(1, Math.ceil(62 / slotWidth));
      const bars = report.days.map((day, index) => {
        const x = left + slotWidth * index + (slotWidth - barWidth) / 2;
        let y = baseline;
        const segments = ["normal", "late", "absent"].map((status) => {
          const segmentHeight = day[status] / maxValue * plotHeight;
          y -= segmentHeight;
          return `<rect class="attendance-trend-bar ${status}" x="${x}" y="${y}" width="${barWidth}" height="${segmentHeight}"></rect>`;
        }).join("");
        const title = `${dateLabel(day.date)} · ปกติ ${day.normal} · มาสาย ${day.late} · ขาด ${day.absent}`;
        const label = (report.days.length - 1 - index) % labelEvery === 0
          ? `<text class="attendance-trend-date-label" x="${x + barWidth / 2}" y="${height - 10}" text-anchor="middle">${escapeHtml(attendanceTrendDateLabel(day.date))}</text>`
          : "";
        return `<g><title>${escapeHtml(title)}</title>${segments}${label}</g>`;
      }).join("");
      plot.innerHTML = `<svg role="img" aria-label="กราฟแท่งสถิติการเข้าเรียนรายวัน" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><g>${grid.join("")}</g>${bars}</svg>`;
    });
  }

  async function loadActivityAttendance() {
    const to = todayKey(new Date()) < state.settings.period_end
      ? todayKey(new Date()) : state.settings.period_end;
    const scans = await loadArrivalScans(state.settings.period_start, to, true);
    const attendance = new Map();
    scans.forEach((scan) => {
      if (!isScheduledDate(scan.scan_date)) return;
      if (!attendance.has(scan.student_id)) attendance.set(scan.student_id, new Set());
      attendance.get(scan.student_id).add(scan.activity_id);
    });
    state.activityAttendance = attendance;
  }

  function byStudentId(id) {
    return state.students.find((student) => student.student_id === id);
  }

  function activityName(id) {
    return state.activities.find((activity) => activity.id === id)?.name || "เช็กชื่อประจำวัน";
  }

  function requireSuccess(result) {
    if (result.error) throw result.error;
    return result.data;
  }

  function setActiveView(viewId) {
    $$(".app-section").forEach((section) => section.classList.toggle("hidden", section.id !== viewId));
    $$(".tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.view === viewId));
    if (viewId === "reports-view") renderReports();
    if (viewId === "history-view") renderHistory();
    if (viewId === "students-view") renderStudents();
  }

  function selectMode(mode) {
    if (mode !== "scanner" && mode !== "admin") return;
    state.selectedMode = mode;
    entryView.classList.add("hidden");
    loginView.classList.remove("hidden");
    $("#login-heading").textContent = mode === "scanner" ? "เปิดหน้าแสกนบัตร" : "เข้าสู่ระบบผู้ดูแล";
    $("#login-description").textContent = mode === "scanner"
      ? "ใช้บัญชีผู้ดูแลเพื่อเปิดรับการแตะบัตร"
      : "ใช้บัญชีผู้ดูแลเพื่อจัดการระบบ";
    $("#login-mode-label").textContent = mode === "scanner" ? "RFID SCANNER ACCESS" : "ADMIN ACCESS";
    $("#login-title").textContent = mode === "scanner" ? "เข้าสู่ระบบเพื่อเริ่มแสกน" : "เข้าสู่ระบบผู้ดูแล";
    $("#login-submit").textContent = mode === "scanner" ? "เริ่มแสกนบัตร" : "เข้าสู่ระบบ";
    $("#login-message").textContent = "";
    $("#login-form").reset();
    $("#login-email").focus();
  }

  function showAuthenticatedUser(user, mode) {
    state.selectedMode = mode;
    document.body.classList.toggle("kiosk-mode", mode === "scanner");
    entryView.classList.add("hidden");
    loginView.classList.add("hidden");
    appView.classList.toggle("hidden", mode !== "admin");
    kioskView.classList.toggle("hidden", mode !== "scanner");
    $("#account-bar").classList.remove("hidden");
    $("#account-email").textContent = `${mode === "scanner" ? "หน้าแสกน" : "ผู้ดูแล"} · ${user.email || "ผู้ใช้"}`;
    $("#today-label").textContent = new Date().toLocaleDateString("th-TH", {
      timeZone: "Asia/Bangkok", weekday: "long", year: "numeric", month: "long", day: "numeric"
    });
    updateKioskClock();
    $("#card-input").disabled = mode !== "admin";
    $("#scan-form button").disabled = mode !== "admin";
    $("#kiosk-card-input").disabled = mode !== "scanner";
    (mode === "scanner" ? $("#kiosk-card-input") : $("#card-input")).focus();
  }

  let connectionVersion = 0;
  let connectionTimer;
  function showConnection(connected) {
    if (state.selectedMode !== "scanner") return;
    connectionVersion++;
    clearTimeout(connectionTimer);
    const badge = $("#kiosk-connection");
    const online = navigator.onLine && connected;
    badge.dataset.online = String(online);
    badge.textContent = !navigator.onLine ? "ออฟไลน์" : online ? "ระบบออนไลน์" : "เชื่อมต่อไม่ได้";
    if (navigator.onLine) connectionTimer = setTimeout(checkConnection, 120000);
  }

  async function checkConnection() {
    if (!db || state.selectedMode !== "scanner" || document.hidden) return;
    const version = ++connectionVersion;
    let connected = false;
    try {
      const response = await db.from("app_settings").select("id", { head: true }).eq("id", 1);
      connected = !response.error;
    } catch {
      // A failed connection check must never interrupt a scan.
    }
    if (version === connectionVersion) showConnection(connected);
  }

  async function loadData() {
    try {
      await loadDashboardData();
      showConnection(true);
    } catch (error) {
      void checkConnection();
      throw error;
    }
  }

  async function loadDashboardData() {
    const today = todayKey(new Date());
    const [students, activities, holidays, settings, metrics, recentScans] = await Promise.all([
      db.from("students").select("*").order("student_id").range(0, 9999),
      db.from("activities").select("*").order("name").range(0, 9999),
      db.from("holidays").select("*").order("holiday_date").range(0, 9999),
      db.from("app_settings").select("*").eq("id", 1).single(),
      db.from("student_activity_metrics").select("*").range(0, 9999),
      db.from("scans").select("*").order("scanned_at", { ascending: false }).range(0, 7)
    ]);
    state.students = requireSuccess(students) || [];
    state.activities = requireSuccess(activities) || [];
    state.holidays = requireSuccess(holidays) || [];
    state.settings = requireSuccess(settings);
    state.metrics = new Map((requireSuccess(metrics) || []).map((metric) => [metric.student_id, metric]));
    state.recentScans = requireSuccess(recentScans) || [];
    await loadAbsenceDays();
    state.todayScans = await loadTodayScans(today);
    const dailySummary = summarizeToday(state.todayScans);
    state.todayCount = dailySummary.arrivals;
    state.normalTodayCount = dailySummary.normal;
    state.lateTodayCount = dailySummary.late;
    state.earlyTodayCount = dailySummary.early;
    state.presentTodayCount = dailySummary.present;
    if (state.selectedMode === "scanner") {
      renderKioskRate();
      renderKioskPeriod(localTime(new Date()));
    }
    await loadActivityAttendance();
    initializeAttendanceReportFilters();
    initializeDailyAttendanceFilters();
    initializeAttendanceTrendFilters();
    await Promise.all([
      loadDashboardMonth(state.dashboardMonth || today.slice(0, 7)),
      loadAttendanceReport(),
      loadDailyAttendanceReport(),
      loadAttendanceTrend()
    ]);
    renderAll();
    await renderHistory();
    if (state.selectedMode === "admin") {
      $("#card-input").disabled = false;
      $("#scan-form button").disabled = false;
    } else {
      $("#kiosk-card-input").disabled = false;
    }
  }

  function renderAll() {
    renderStats();
    renderStudents();
    renderReports();
    renderAttendanceReport();
    renderDailyAttendanceReport();
    renderAttendanceTrend();
    renderRecentScans();
    renderKioskSummary();
    if (state.lookupStudentId) renderKioskLookup();
    renderActivities();
    renderHolidays();
    renderActivityOptions();
    populateSettings();
  }

  const countFrames = new WeakMap();
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  function updateKioskCount(selector, value) {
    const element = $(selector);
    const from = Number(element.textContent);
    cancelAnimationFrame(countFrames.get(element));
    if (state.selectedMode !== "scanner" || document.hidden || reduceMotion.matches ||
        !Number.isFinite(from) || !Number.isFinite(value) || from === value) {
      element.textContent = value;
      return;
    }
    const start = performance.now();
    function step(now) {
      const progress = Math.min(1, Math.max(0, (now - start) / 420));
      element.textContent = Math.round(from + (value - from) * (1 - (1 - progress) ** 3));
      if (progress < 1) countFrames.set(element, requestAnimationFrame(step));
    }
    countFrames.set(element, requestAnimationFrame(step));
  }

  function renderStats() {
    const activeCount = state.students.filter((student) => student.active).length;
    $("#stat-students").textContent = activeCount;
    $("#stat-today").textContent = state.todayCount;
    $("#stat-normal").textContent = state.normalTodayCount;
    $("#stat-late").textContent = state.lateTodayCount;
    const today = todayKey(new Date());
    const inTerm = today >= state.settings.period_start && today <= state.settings.period_end;
    const scheduledToday = inTerm && isScheduledDate(today);
    $("#stat-absent").textContent = scheduledToday ? "—" : "0";
    $("#stat-absence-note").textContent = scheduledToday ? "สรุปหลังสิ้นวัน" : "วันนี้ไม่ใช่วันทำการ";
    updateKioskCount("#kiosk-active-count", activeCount);
    updateKioskCount("#kiosk-present-count", state.presentTodayCount);
    updateKioskCount("#kiosk-on-time-count", state.normalTodayCount);
    updateKioskCount("#kiosk-late-count", state.lateTodayCount);
    $("#kiosk-absent-count").textContent = scheduledToday ? "—" : "0";
    $("#kiosk-absence-note").textContent = scheduledToday
      ? "วันขาดจะสรุปเมื่อผ่านวันทำการนี้แล้ว" : "วันนี้ไม่ใช่วันทำการ";
    const monthly = state.monthlyAttendance;
    $("#month-students").textContent = monthly ? monthly.students : "0";
    $("#month-normal").textContent = monthly ? monthly.normal : "0";
    $("#month-late").textContent = monthly ? monthly.late : "0";
    $("#month-absent").textContent = monthly ? monthly.absent : "0";
    $("#kiosk-month-students").textContent = monthly ? monthly.students : "0";
    $("#kiosk-month-normal").textContent = monthly ? monthly.normal : "0";
    $("#kiosk-month-late").textContent = monthly ? monthly.late : "0";
    $("#kiosk-month-absent").textContent = monthly ? monthly.absent : "0";
    renderAttendanceDonut("#month-attendance-chart", monthly);
    renderAttendanceDonut("#kiosk-month-attendance-chart", monthly);
  }

  function renderAttendanceDonut(selector, monthly) {
    const chart = $(selector);
    if (!chart) return;
    const values = {
      normal: Number(monthly?.normal || 0),
      late: Number(monthly?.late || 0),
      absent: Number(monthly?.absent || 0)
    };
    const total = values.normal + values.late + values.absent;
    const circumference = 2 * Math.PI * 64;
    let offset = 0;
    ["normal", "late", "absent"].forEach((status) => {
      const segment = chart.querySelector(`[data-status="${status}"]`);
      const length = total ? circumference * values[status] / total : 0;
      segment.style.strokeDasharray = `${length} ${circumference}`;
      segment.style.strokeDashoffset = `${-offset}`;
      const percentage = chart.querySelector(`[data-percent="${status}"]`);
      if (percentage) percentage.textContent = total ? `${Math.round(values[status] / total * 100)}%` : "0%";
      offset += length;
    });
    chart.querySelector("[data-total]").textContent = total.toLocaleString("th-TH");
    chart.querySelector("svg").setAttribute(
      "aria-label",
      `ยอดสะสมในเดือนที่เลือก มาปกติ ${values.normal} มาสาย ${values.late} ขาดเรียน ${values.absent} รวม ${total} รายการ`
    );
  }

  function renderRecentScans() {
    const scans = state.recentScans;
    $("#recent-scans").innerHTML = scans.length ? scans.map((scan) => {
      const student = byStudentId(scan.student_id);
      return `<div class="recent-item"><div class="recent-main"><strong>${escapeHtml(student?.full_name || scan.student_id)}</strong><small>${escapeHtml(dateTimeLabel(scan.scanned_at))} · ${scan.scan_type === "departure" ? "เวลาออก" : "เวลาเข้า"} · ${escapeHtml(activityName(scan.activity_id))}</small></div><span class="badge ${scan.status}">${escapeHtml(scanStatusLabel(scan))}</span></div>`;
    }).join("") : '<p class="muted">ยังไม่มีรายการ</p>';
  }

  function renderKioskSummary() {
    const student = state.currentStudent;
    $("#kiosk-student-name").textContent = student?.full_name || "รอแตะบัตร";
    $("#kiosk-student-branch").textContent = student?.branch || "—";
    $("#kiosk-student-level").textContent = student?.level || "—";
    $("#kiosk-student-room").textContent = student?.room || "—";
    $("#kiosk-student-number").textContent = student?.student_number || student?.student_id || "—";
    if (!student) {
      $("#kiosk-attendance-days").textContent = "—";
      $("#kiosk-attendance-percent").textContent = "—";
      $("#kiosk-record-time").textContent = "—";
      $("#kiosk-record-type").textContent = "";
      $("#kiosk-record-type").removeAttribute("data-status");
      $("#kiosk-scan-instruction").textContent = "แตะบัตรได้เลย ระบบจะบันทึกอัตโนมัติ";
      return;
    }
    const metrics = studentMetrics(student);
    $("#kiosk-attendance-days").textContent = metrics.days;
    $("#kiosk-attendance-percent").textContent = metrics.percent.toFixed(1);
    let lastScan = null;
    state.todayScans.forEach((scan) => {
      if (scan.student_id === student.student_id && (!lastScan || scan.scanned_at > lastScan.scanned_at)) lastScan = scan;
    });
    $("#kiosk-record-time").textContent = lastScan ? dateTimeLabel(lastScan.scanned_at) : "—";
    $("#kiosk-record-type").dataset.status = lastScan?.status || "";
    $("#kiosk-record-type").textContent = lastScan
      ? `${lastScan.scan_type === "departure" ? "เวลาออก" : "เวลาเข้า"} · ${scanStatusLabel(lastScan)}`
      : "ยังไม่มีรายการวันนี้";
    const hasArrival = state.todayScans.some((scan) => scan.student_id === student.student_id &&
      scan.scan_type === "arrival" && scan.activity_id === null);
    const hasDeparture = state.todayScans.some((scan) => scan.student_id === student.student_id &&
      scan.scan_type === "departure" && scan.activity_id === null);
    $("#kiosk-scan-instruction").textContent = !hasArrival
      ? "แตะครั้งแรกเพื่อลงเวลาเข้าเรียน"
      : hasDeparture ? "บันทึกเข้าและออกครบแล้ววันนี้" : "แตะเพื่อบันทึกเวลาออกได้ตั้งแต่ 13:00 น.";
  }

  function renderKioskLookup() {
    const result = $("#kiosk-lookup-result");
    if (!state.lookupStudentId) return;
    const student = byStudentId(state.lookupStudentId);
    result.classList.remove("hidden");
    $("#kiosk-lookup-panel").classList.add("has-result");
    if (!student) {
      result.textContent = "ไม่พบข้อมูลนักเรียน กรุณาตรวจสอบเลขประจำตัวแล้วลองอีกครั้ง";
      return;
    }
    const metrics = studentMetrics(student);
    const forecast = studentForecast(student, state.forecastRate);
    const criteriaEnabled = state.settings.require_days || state.settings.require_hours ||
      state.settings.require_activities || state.settings.require_percent;
    const resultLabel = criteriaEnabled ? (metrics.passed ? "ผ่านเกณฑ์" : "ยังไม่ผ่านเกณฑ์") : "ยังไม่ได้กำหนดเกณฑ์";
    const categoryLabels = {
      attendance: "เข้าแถว",
      organization: "องค์การ/กิจกรรมโรงเรียน",
      vocational: "ชมรมวิชาชีพ"
    };
    const forecasts = Object.entries(forecast.categories).map(([key, category]) => {
      const current = category.currentPercent === null ? "—" : `${category.currentPercent.toFixed(1)}%`;
      const projected = category.percent === null ? "—" : `${category.percent.toFixed(1)}%`;
      return `<div><span>${categoryLabels[key]}</span><strong>${current} → ${projected}</strong><small class="badge ${category.status}">${escapeHtml(category.label)}</small></div>`;
    }).join("");
    const activityRows = forecast.activities.length ? forecast.activities.map((activity) =>
      `<li><span><strong>${escapeHtml(activity.name)}</strong><small>${escapeHtml(activity.category === "organization" ? "องค์การ/กิจกรรมโรงเรียน" : activity.category === "vocational" ? "ชมรมวิชาชีพ" : "ยังไม่จัดหมวด")} · ${escapeHtml(activity.date ? dateLabel(activity.date) : "ไม่ระบุวัน")} · ${activity.hours.toFixed(1)} ชม.</small></span><span>${escapeHtml(activity.status)}${activity.projected ? `<small>คาดรับ ${activity.projected.toFixed(1)} ชม.</small>` : ""}</span></li>`
    ).join("") : '<li class="muted">ยังไม่มีกิจกรรมที่กำหนด</li>';
    result.innerHTML = `
      <div class="kiosk-lookup-student">
        <strong>${escapeHtml(student.full_name)}</strong>
        <span>รหัส ${escapeHtml(student.student_id)} · ${escapeHtml(student.class_name || "ไม่ระบุชั้น")}</span>
      </div>
      <div class="kiosk-lookup-stats">
        <div><span>วันเข้าร่วม</span><strong>${metrics.days}</strong></div>
        <div><span>วันขาด</span><strong>${metrics.absent}</strong></div>
        <div><span>มาปกติ</span><strong>${metrics.normal}</strong></div>
        <div><span>มาสาย</span><strong>${metrics.late}</strong></div>
        <div><span>ร้อยละปกติ</span><strong>${metrics.percent.toFixed(1)}%</strong></div>
        <div><span>กิจกรรม / ชั่วโมง</span><strong>${metrics.activities} / ${metrics.hours.toFixed(1)}</strong></div>
        <div><span>ผลประเมิน</span><strong>${resultLabel}</strong></div>
      </div>
      <section class="student-forecast">
        <h4>พยากรณ์รายบุคคล · เข้าร่วม ${state.forecastRate}% ของโอกาสที่เหลือ</h4>
        <p>ประเมินจากวันเข้าแถวและกิจกรรมที่ยังไม่ถึงวันจัด โดยเทียบเกณฑ์เดิม (ผ่าน ≥60%, เกือบผ่าน ≥50%)</p>
        <div class="student-forecast-grid">${forecasts}</div>
        <strong class="forecast-overall badge ${forecast.overall.status}">ผลรวม: ${escapeHtml(forecast.overall.label)}</strong>
        <ul class="student-activity-forecast">${activityRows}</ul>
      </section>`;
  }

  function handleKioskLookup(event) {
    event.preventDefault();
    const query = $("#kiosk-lookup-number").value.trim();
    if (!query) return;
    const matchesById = state.students.filter((record) => record.student_id === query);
    const matchesByNumber = state.students.filter((record) => record.student_number && record.student_number === query);
    const matches = matchesById.length ? matchesById : matchesByNumber;
    if (matches.length > 1) {
      const result = $("#kiosk-lookup-result");
      result.classList.remove("hidden");
      result.textContent = "พบเลขประจำตัวซ้ำในทะเบียน กรุณาค้นหาด้วยรหัสนักเรียนแทน";
      return;
    }
    state.lookupStudentId = matches[0]?.student_id || query;
    renderKioskLookup();
  }

  function clearKioskLookup() {
    const result = $("#kiosk-lookup-result");
    state.lookupStudentId = "";
    $("#kiosk-lookup-number").value = "";
    result.textContent = "";
    result.classList.add("hidden");
    $("#kiosk-lookup-panel").classList.remove("has-result");
  }

  function scheduleKioskScan() {
    const input = $("#kiosk-card-input");
    const cardUid = input.value.trim();
    window.clearTimeout(kioskScanDebounceTimer);
    if (kioskScanInProgress || !/^\d{7,10}$/.test(cardUid)) return;
    kioskScanDebounceTimer = window.setTimeout(() => {
      if (!kioskScanInProgress && input.value.trim() === cardUid) {
        $("#kiosk-scan-form").requestSubmit();
      }
    }, 450);
  }

  function renderStudents() {
    const query = ($("#student-search")?.value || "").trim().toLocaleLowerCase();
    const filtered = state.students.filter((student) =>
      [student.student_id, student.student_number, student.full_name, student.branch, student.level, student.room, student.class_name, student.card_uid]
        .some((value) => String(value || "").toLocaleLowerCase().includes(query)));
    $("#students-table").innerHTML = filtered.length ? filtered.map((student) =>
      `<tr><td>${escapeHtml(student.student_id)}</td><td>${escapeHtml(student.full_name)}</td><td>${escapeHtml(student.branch)}</td><td>${escapeHtml(student.level)}</td><td>${escapeHtml(student.room)}</td><td>${escapeHtml(student.student_number)}</td><td>${escapeHtml(student.class_name)}</td><td>${escapeHtml(student.card_uid)}</td><td><span class="badge ${student.active ? "normal" : "inactive"}">${student.active ? "ใช้งาน" : "ปิดใช้"}</span></td><td><button class="row-action student-toggle" data-id="${escapeHtml(student.student_id)}" data-active="${student.active}" type="button">${student.active ? "ปิดใช้" : "เปิดใช้"}</button></td></tr>`
    ).join("") : '<tr><td colspan="10">ไม่พบรายชื่อนักเรียน</td></tr>';
  }

  function scheduledDaysBetween(start, end) {
    if (!start || !end || start > end) return 0;
    const weekdays = new Set(state.settings.weekdays || []);
    const holidays = new Set(state.holidays.map((holiday) => holiday.holiday_date));
    const cursor = new Date(`${start}T00:00:00Z`);
    const lastDay = new Date(`${end}T00:00:00Z`);
    let days = 0;
    while (cursor <= lastDay) {
      if (weekdays.has(cursor.getUTCDay()) && !holidays.has(calendarKey(cursor))) days += 1;
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return days;
  }

  function expectedDays() {
    return scheduledDaysBetween(state.settings?.period_start, state.settings?.period_end);
  }

  async function loadAbsenceDays() {
    const settings = state.settings;
    if (!settings?.period_start || !settings?.period_end) {
      state.absenceDays = new Map(state.students.map((student) => [student.student_id, 0]));
      state.absenceCacheKey = "";
      return;
    }
    const today = new Date(`${todayKey(new Date())}T00:00:00Z`);
    today.setUTCDate(today.getUTCDate() - 1);
    const end = calendarKey(today) < settings.period_end ? calendarKey(today) : settings.period_end;
    const studentIds = state.students.map((student) => student.student_id).sort();
    const cacheKey = JSON.stringify([
      settings.period_start, end, settings.weekdays,
      state.holidays.map((holiday) => holiday.holiday_date).sort(), studentIds
    ]);
    if (cacheKey === state.absenceCacheKey) return;

    const expected = scheduledDaysBetween(settings.period_start, end);
    if (!expected) {
      state.absenceDays = new Map(studentIds.map((studentId) => [studentId, 0]));
      state.absenceCacheKey = cacheKey;
      return;
    }

    if (settings.period_end <= end) {
      const totalExpected = expectedDays();
      state.absenceDays = new Map(state.students.map((student) => [
        student.student_id,
        Math.max(0, totalExpected - Number(state.metrics.get(student.student_id)?.attendance_days || 0))
      ]));
      state.absenceCacheKey = cacheKey;
      return;
    }

    const weekdays = new Set(settings.weekdays || []);
    const holidays = new Set(state.holidays.map((holiday) => holiday.holiday_date));
    const attendedDates = new Map();
    const pageSize = 1000;
    for (let offset = 0; ; offset += pageSize) {
      const page = requireSuccess(await db.from("scans").select("student_id,scan_date")
        .eq("scan_type", "arrival").gte("scan_date", settings.period_start).lte("scan_date", end)
        .order("id").range(offset, offset + pageSize - 1)) || [];
      page.forEach((scan) => {
        const weekday = new Date(`${scan.scan_date}T00:00:00Z`).getUTCDay();
        if (!weekdays.has(weekday) || holidays.has(scan.scan_date)) return;
        if (!attendedDates.has(scan.student_id)) attendedDates.set(scan.student_id, new Set());
        attendedDates.get(scan.student_id).add(scan.scan_date);
      });
      if (page.length < pageSize) break;
    }
    state.absenceDays = new Map(state.students.map((student) => [
      student.student_id,
      Math.max(0, expected - (attendedDates.get(student.student_id)?.size || 0))
    ]));
    state.absenceCacheKey = cacheKey;
  }

  function studentMetrics(student) {
    const summary = state.metrics.get(student.student_id) || {};
    const denominator = expectedDays();
    const percent = denominator ? Math.min(100, Number(summary.normal_days || 0) * 100 / denominator) : 0;
    const checks = [];
    if (state.settings.require_days) checks.push(Number(summary.attendance_days || 0) >= state.settings.min_days);
    if (state.settings.require_hours) checks.push(Number(summary.total_hours || 0) >= Number(state.settings.min_hours));
    if (state.settings.require_activities) checks.push(Number(summary.activity_count || 0) >= state.settings.min_activities);
    if (state.settings.require_percent) checks.push(percent >= Number(state.settings.min_percent));
    return {
      days: Number(summary.attendance_days || 0),
      absent: Number(state.absenceDays.get(student.student_id) || 0),
      normal: Number(summary.normal_days || 0),
      late: Number(summary.late_days || 0),
      activities: Number(summary.activity_count || 0),
      hours: Number(summary.total_hours || 0),
      percent,
      passed: checks.length > 0 && checks.every(Boolean)
    };
  }

  function categoryEvaluation(numerator, denominator) {
    if (!denominator) return { percent: null, status: "unconfigured", label: "ยังไม่กำหนด" };
    const percent = Math.min(100, numerator * 100 / denominator);
    if (percent >= 60) return { percent, status: "pass", label: "ผ่านแล้วครับ" };
    if (percent >= 50) return { percent, status: "near", label: "ใกล้ผ่านแล้ว" };
    return { percent, status: "fail", label: "ยังไม่ผ่าน" };
  }

  function forecastResult(percent, missingScheduleHours) {
    if (missingScheduleHours > 0) {
      return { status: "incomplete", label: "กำหนดวันกิจกรรม", percent };
    }
    if (percent === null) return { status: "unconfigured", label: "ยังไม่กำหนด", percent: null };
    if (percent >= 60) return { status: "pass", label: "มีแนวโน้มผ่าน", percent };
    if (percent >= 50) return { status: "near", label: "เสี่ยงเกือบผ่าน", percent };
    return { status: "fail", label: "เสี่ยงไม่ผ่าน", percent };
  }

  function forecastActivityCategory(student, category, earnedHours, totalHours, rate) {
    const attended = state.activityAttendance.get(student.student_id) || new Set();
    const now = todayKey(new Date());
    const firstEligibleDate = now > state.settings.period_start ? now : state.settings.period_start;
    const activities = state.activities.filter((activity) => activity.category === category);
    let remainingHours = 0;
    let missingScheduleHours = 0;
    activities.forEach((activity) => {
      if (attended.has(activity.id)) return;
      if (!activity.activity_date) {
        missingScheduleHours += Number(activity.hours || 0);
      } else if (activity.activity_date >= firstEligibleDate &&
        activity.activity_date <= state.settings.period_end) {
        remainingHours += Number(activity.hours || 0);
      }
    });
    const percent = totalHours
      ? Math.min(100, (earnedHours + remainingHours * rate) * 100 / totalHours)
      : null;
    return {
      ...forecastResult(percent, missingScheduleHours),
      currentPercent: totalHours ? Math.min(100, earnedHours * 100 / totalHours) : null,
      earned: earnedHours, total: totalHours, remaining: remainingHours, missingScheduleHours
    };
  }

  function studentForecast(student, percentage) {
    const summary = state.metrics.get(student.student_id) || {};
    const rate = percentage / 100;
    const today = todayKey(new Date());
    const tomorrow = new Date(`${today}T00:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const tomorrowKey = calendarKey(tomorrow);
    let remainingLineupDays = scheduledDaysBetween(
      tomorrowKey > state.settings.period_start ? tomorrowKey : state.settings.period_start,
      state.settings.period_end
    );
    const todayHasArrival = state.todayScans.some((scan) =>
      scan.student_id === student.student_id && scan.scan_type === "arrival" && scan.activity_id === null);
    if (!todayHasArrival && today >= state.settings.period_start && today <= state.settings.period_end &&
      isScheduledDate(today) && localTime(new Date()) <= state.settings.cutoff_time.slice(0, 5)) {
      remainingLineupDays += 1;
    }
    const lineupTotal = expectedDays();
    const lineupEarned = Number(summary.lineup_normal_days || 0);
    const lineupPercent = lineupTotal
      ? Math.min(100, (lineupEarned + remainingLineupDays * rate) * 100 / lineupTotal)
      : null;
    const attendance = {
      ...forecastResult(lineupPercent, 0),
      currentPercent: lineupTotal ? Math.min(100, lineupEarned * 100 / lineupTotal) : null,
      earned: lineupEarned, total: lineupTotal, remaining: remainingLineupDays
    };
    const categories = {
      attendance,
      organization: forecastActivityCategory(student, "organization",
        Number(summary.organization_hours || 0),
        state.activities.filter((activity) => activity.category === "organization")
          .reduce((sum, activity) => sum + Number(activity.hours || 0), 0), rate),
      vocational: forecastActivityCategory(student, "vocational",
        Number(summary.vocational_hours || 0),
        state.activities.filter((activity) => activity.category === "vocational")
          .reduce((sum, activity) => sum + Number(activity.hours || 0), 0), rate)
    };
    let overall;
    const results = Object.values(categories);
    if (results.some((result) => result.status === "incomplete")) {
      overall = { status: "incomplete", label: "กำหนดวันกิจกรรมก่อน" };
    } else if (results.some((result) => result.status === "fail" || result.status === "unconfigured")) {
      overall = { status: "fail", label: "เสี่ยงไม่ผ่าน" };
    } else if (results.every((result) => result.status === "pass")) {
      overall = { status: "pass", label: "มีแนวโน้มผ่าน" };
    } else {
      overall = { status: "near", label: "เสี่ยงเกือบผ่าน" };
    }
    const attended = state.activityAttendance.get(student.student_id) || new Set();
    const firstEligibleDate = today > state.settings.period_start ? today : state.settings.period_start;
    const activities = state.activities.map((activity) => {
      const isAttended = attended.has(activity.id);
      const categorized = activity.category === "organization" || activity.category === "vocational";
      const isFuture = categorized && activity.activity_date && activity.activity_date >= firstEligibleDate &&
        activity.activity_date <= state.settings.period_end && !isAttended;
      return {
        name: activity.name,
        category: activity.category,
        date: activity.activity_date || "",
        hours: Number(activity.hours || 0),
        earned: isAttended ? Number(activity.hours || 0) : 0,
        projected: isFuture ? Number(activity.hours || 0) * rate : 0,
        status: isAttended ? "บันทึกแล้ว" : !categorized ? "ยังไม่จัดหมวด" : isFuture ? "โอกาสที่เหลือ" :
          activity.activity_date ? "ผ่านวันจัดแล้ว" : "ยังไม่ระบุวันจัด"
      };
    });
    return { categories, overall, activities, percentage };
  }

  function overallEvaluation(results) {
    if (results.some((result) => result.status === "fail" || result.status === "unconfigured")) {
      return { status: "fail", label: "ไม่ผ่าน" };
    }
    if (results.every((result) => result.status === "pass")) {
      return { status: "pass", label: "ผ่าน" };
    }
    return { status: "near", label: "เกือบผ่าน" };
  }

  function reportRows() {
    const query = ($("#report-search")?.value || "").trim().toLocaleLowerCase();
    const filter = $(".report-filter-button.active")?.dataset.reportFilter || "all";
    const denominator = expectedDays();
    const categoryHours = state.activities.reduce((totals, activity) => {
      if (activity.category === "organization" || activity.category === "vocational") {
        totals[activity.category] += Number(activity.hours || 0);
      }
      return totals;
    }, { organization: 0, vocational: 0 });
    return state.students.filter((student) => student.active &&
      [student.student_id, student.student_number, student.full_name, student.branch, student.level, student.room, student.class_name]
        .some((value) => String(value || "").toLocaleLowerCase().includes(query)))
      .map((student) => {
        const summary = state.metrics.get(student.student_id) || {};
        const attendance = categoryEvaluation(Number(summary.lineup_normal_days || 0), denominator);
        const organization = categoryEvaluation(Number(summary.organization_hours || 0), categoryHours.organization);
        const vocational = categoryEvaluation(Number(summary.vocational_hours || 0), categoryHours.vocational);
        const overall = overallEvaluation([attendance, organization, vocational]);
        const forecast = studentForecast(student, state.forecastRate);
        return { student, attendance, organization, vocational, overall, forecast };
      })
      .filter((row) => filter === "all" || row.overall.status === filter);
  }

  function reportResultCell(result) {
    const percent = result.percent === null ? "—" : `${result.percent.toFixed(1)}%`;
    return `<td>${percent}</td><td><span class="badge ${result.status}">${result.label}</span></td>`;
  }

  function renderReports() {
    if (!state.settings) return;
    $("#report-policy").textContent =
      `เข้าแถวคิดจากวันสแกนปกติ ÷ วันทำการ ${expectedDays()} วัน; หมวดกิจกรรมคิดจากชั่วโมงที่เข้าร่วม ÷ ชั่วโมงรวมที่กำหนดในหมวด · รายหมวด: ผ่าน ≥60%, เกือบผ่าน 50–<60%, ไม่ผ่าน <50% · ผลรวม: ผ่านเมื่อครบ 3 หมวด, เกือบผ่านเมื่อทุกหมวด ≥50% แต่ยังมีหมวด <60%, ไม่ผ่านเมื่อมีหมวด <50% หรือยังไม่กำหนด · พยากรณ์สมมติเข้าร่วม ${state.forecastRate}% ของโอกาสที่เหลือ · กิจกรรมที่ยังไม่ระบุวันจัดสามารถกรอกภายหลังได้ แต่จะยังไม่นับเป็นโอกาสอนาคต · เวลาปกติไม่เกิน ${state.settings.cutoff_time.slice(0, 5)} น.`;
    const rows = reportRows();
    $("#reports-table").innerHTML = rows.length ? rows.map((row, index) => {
      const { student } = row;
      return `<tr><td>${index + 1}</td><td>${escapeHtml(student.student_id)}</td><td>${escapeHtml(student.student_number || "—")}</td><td>${escapeHtml(student.full_name)}</td><td>${escapeHtml(student.branch || "—")}</td><td>${escapeHtml(student.level || "—")}</td><td>${escapeHtml(student.room || "—")}</td>${reportResultCell(row.attendance)}${reportResultCell(row.organization)}${reportResultCell(row.vocational)}<td><span class="badge ${row.overall.status}">${row.overall.label}</span></td>${forecastResultCell(row.forecast.categories.attendance)}${forecastResultCell(row.forecast.categories.organization)}${forecastResultCell(row.forecast.categories.vocational)}<td><span class="badge ${row.forecast.overall.status}">${row.forecast.overall.label}</span></td></tr>`;
    }).join("") : '<tr><td colspan="18">ไม่พบรายชื่อนักเรียนตามตัวกรอง</td></tr>';
  }

  function forecastResultCell(result) {
    const percent = result.percent === null ? "" : ` ${result.percent.toFixed(1)}%`;
    return `<td><span class="badge ${result.status}">${escapeHtml(result.label)}${percent}</span></td>`;
  }

  function initializeAttendanceReportFilters() {
    const today = todayKey(new Date());
    const end = today < state.settings.period_start ? state.settings.period_start
      : today < state.settings.period_end ? today : state.settings.period_end;
    const monthStart = `${end.slice(0, 7)}-01`;
    const start = monthStart > state.settings.period_start ? monthStart : state.settings.period_start;
    if (!$("#attendance-report-from").value) $("#attendance-report-from").value = start;
    if (!$("#attendance-report-to").value) $("#attendance-report-to").value = end;
    [
      ["#attendance-report-branch", "branch", "ทุกสาขา"],
      ["#attendance-report-level", "level", "ทุกระดับ"],
      ["#attendance-report-room", "room", "ทุกห้อง"]
    ].forEach(([selector, field, placeholder]) => {
      const select = $(selector);
      const selected = select.value;
      const values = Array.from(new Set(state.students.map((student) => student[field]).filter(Boolean))).sort();
      select.innerHTML = `<option value="">${placeholder}</option>` + values.map((value) =>
        `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("");
      if (values.includes(selected)) select.value = selected;
    });
  }

  async function loadAttendanceReport() {
    const requestedFrom = $("#attendance-report-from").value;
    const requestedTo = $("#attendance-report-to").value;
    if (!requestedFrom || !requestedTo || requestedFrom > requestedTo) {
      throw new Error("ช่วงวันที่รายงานไม่ถูกต้อง");
    }
    const from = requestedFrom > state.settings.period_start ? requestedFrom : state.settings.period_start;
    const latest = [requestedTo, todayKey(new Date()), state.settings.period_end].sort()[0];
    const to = latest < from ? from : latest;
    const scans = latest < from ? [] : await loadArrivalScans(from, to, false);
    state.reportAttendanceRange = { from, to };
    state.reportAttendance = attendanceRollup(scans, state.students, from, to);
    renderAttendanceReport();
  }

  function renderAttendanceReport() {
    const report = state.reportAttendance;
    if (!report) return;
    const branch = $("#attendance-report-branch").value;
    const level = $("#attendance-report-level").value;
    const room = $("#attendance-report-room").value;
    const risk = $("#attendance-report-risk").value;
    const query = $("#attendance-report-search").value.trim().toLocaleLowerCase();
    const filteredRows = state.students.filter((student) => student.active &&
      (!branch || student.branch === branch) &&
      (!level || student.level === level) &&
      (!room || student.room === room) &&
      [student.student_id, student.student_number, student.full_name, student.class_name]
        .some((value) => String(value || "").toLocaleLowerCase().includes(query)));
    const cohortRows = filteredRows.map((student) => ({
      student,
      counts: report.perStudent.get(student.student_id) || { normal: 0, late: 0, absent: report.expectedDays },
      forecast: studentForecast(student, state.forecastRate)
    }));
    const needsFollowUp = (status) => ["fail", "near", "incomplete", "unconfigured"].includes(status);
    $("#forecast-risk-attendance").textContent = cohortRows.filter((row) => needsFollowUp(row.forecast.categories.attendance.status)).length;
    $("#forecast-risk-organization").textContent = cohortRows.filter((row) => needsFollowUp(row.forecast.categories.organization.status)).length;
    $("#forecast-risk-vocational").textContent = cohortRows.filter((row) => needsFollowUp(row.forecast.categories.vocational.status)).length;
    $("#forecast-risk-overall").textContent = cohortRows.filter((row) => needsFollowUp(row.forecast.overall.status)).length;
    const selectedRows = cohortRows.filter((row) => !risk || row.forecast.overall.status === risk);
    const selectedStudents = selectedRows.map((row) => row.student);
    const studentIds = new Set(selectedStudents.map((student) => student.student_id));
    const totals = Array.from(report.perStudent.entries())
      .filter(([studentId]) => studentIds.has(studentId))
      .reduce((sum, [, counts]) => ({
        normal: sum.normal + counts.normal,
        late: sum.late + counts.late,
        absent: sum.absent + counts.absent
      }), { normal: 0, late: 0, absent: 0 });
    $("#attendance-report-students").textContent = selectedStudents.length;
    $("#attendance-report-normal").textContent = totals.normal;
    $("#attendance-report-absent").textContent = totals.absent;
    $("#attendance-report-late").textContent = totals.late;
    const range = state.reportAttendanceRange;
    $("#attendance-report-note").textContent = range
      ? `ช่วงข้อมูล ${dateLabel(range.from)} ถึง ${dateLabel(range.to)} · ยอดรายเดือน/ช่วงวันที่นับเป็นวัน-นักเรียน · วันขาดสรุปถึงวันทำการก่อนหน้า · พยากรณ์ใช้สมมติฐานเข้าร่วม ${state.forecastRate}% ของโอกาสที่เหลือ`
      : "";
    $("#attendance-report-table").innerHTML = selectedRows.length ? selectedRows.map(({ student, counts, forecast }) =>
      `<tr><td>${escapeHtml(student.student_id)}</td><td>${escapeHtml(student.full_name)}</td><td>${escapeHtml(student.branch || "—")}</td><td>${escapeHtml(student.level || "—")}</td><td>${escapeHtml(student.room || "—")}</td><td>${counts.normal}</td><td>${counts.late}</td><td>${counts.absent}</td>${forecastResultCell(forecast.categories.attendance)}${forecastResultCell(forecast.categories.organization)}${forecastResultCell(forecast.categories.vocational)}<td><span class="badge ${forecast.overall.status}">${escapeHtml(forecast.overall.label)}</span></td></tr>`
    ).join("") : '<tr><td colspan="12">ไม่พบข้อมูลตามตัวกรอง</td></tr>';
  }

  function initializeDailyAttendanceFilters() {
    const dateInput = $("#daily-attendance-date");
    if (!dateInput.value) dateInput.value = todayKey(new Date());
    [
      ["#daily-attendance-level", "level", "ทุกชั้นปี"],
      ["#daily-attendance-branch", "branch", "ทุกสาขา"],
      ["#daily-attendance-room", "room", "ทุกห้อง"]
    ].forEach(([selector, field, placeholder]) => {
      const select = $(selector);
      const selected = select.value;
      const values = Array.from(new Set(state.students.map((student) => student[field]).filter(Boolean)))
        .sort((left, right) => String(left).localeCompare(String(right), "th", { numeric: true, sensitivity: "base" }));
      select.innerHTML = `<option value="">${placeholder}</option>` + values.map((value) =>
        `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("");
      if (values.includes(selected)) select.value = selected;
    });
  }

  async function loadDailyAttendanceReport() {
    const date = $("#daily-attendance-date").value;
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new Error("วันที่รายงานไม่ถูกต้อง");
    }
    const scans = await loadArrivalScans(date, date, false);
    const activeStudents = state.students.filter((student) => student.active);
    const activeIds = new Set(activeStudents.map((student) => student.student_id));
    const arrivals = new Map();
    scans.forEach((scan) => {
      if (!activeIds.has(scan.student_id)) return;
      const record = arrivals.get(scan.student_id) || { normal: false, firstScanAt: null };
      record.normal = record.normal || scan.status === "normal";
      const scanTime = scan.scanned_at ? Date.parse(scan.scanned_at) : NaN;
      if (!Number.isNaN(scanTime) && (record.firstScanAt === null || scanTime < record.firstScanAt)) {
        record.firstScanAt = scanTime;
      }
      arrivals.set(scan.student_id, record);
    });

    const today = todayKey(new Date());
    const inTerm = date >= state.settings.period_start && date <= state.settings.period_end;
    const isScheduled = inTerm && isScheduledDate(date);
    const statusLabels = {
      normal: "มาปกติ", late: "มาสาย", absent: "ขาด",
      pending: "รอสรุป", future: "ยังไม่ถึงวัน", offday: "ไม่มีเรียน"
    };
    const rows = activeStudents.map((student) => {
      const attendance = arrivals.get(student.student_id);
      const status = attendance ? (attendance.normal ? "normal" : "late")
        : isScheduled ? (date < today ? "absent" : date === today ? "pending" : "future")
          : "offday";
      return {
        student,
        status,
        statusLabel: statusLabels[status],
        firstScanAt: attendance && attendance.firstScanAt !== null ? attendance.firstScanAt : null
      };
    });
    state.dailyAttendance = { date, rows };
    renderDailyAttendanceReport();
  }

  function dailyAttendanceRowsForView() {
    if (!state.dailyAttendance) return [];
    const level = $("#daily-attendance-level").value;
    const branch = $("#daily-attendance-branch").value;
    const room = $("#daily-attendance-room").value;
    const compareField = (left, right) => String(left || "").localeCompare(
      String(right || ""), "th", { numeric: true, sensitivity: "base" }
    );
    return state.dailyAttendance.rows.filter(({ student }) =>
      (!level || student.level === level) &&
      (!branch || student.branch === branch) &&
      (!room || student.room === room)
    ).sort((left, right) => {
      for (const field of ["level", "branch", "room", "student_number"]) {
        const order = compareField(left.student[field], right.student[field]);
        if (order) return order;
      }
      return compareField(left.student.student_id, right.student.student_id);
    });
  }

  function renderDailyAttendanceReport() {
    const report = state.dailyAttendance;
    if (!report) return;
    const rows = dailyAttendanceRowsForView();
    const counts = rows.reduce((summary, row) => {
      summary[row.status] = (summary[row.status] || 0) + 1;
      return summary;
    }, {});
    $("#daily-attendance-total").textContent = rows.length;
    $("#daily-attendance-normal").textContent = counts.normal || 0;
    $("#daily-attendance-late").textContent = counts.late || 0;
    $("#daily-attendance-absent").textContent = counts.absent || 0;
    $("#daily-attendance-pending").textContent = counts.pending || 0;
    $("#daily-attendance-note").textContent =
      `${dateLabel(report.date)} · เรียงตามชั้นปี สาขา ห้อง และเลขที่ · วันปัจจุบันจะแสดง “รอสรุป” แทนขาดจนกว่าจะผ่านวันทำการ`;
    $("#daily-attendance-table").innerHTML = rows.length ? rows.map(({ student, status, statusLabel, firstScanAt }, index) =>
      `<tr><td>${index + 1}</td><td>${escapeHtml(student.level || "—")}</td><td>${escapeHtml(student.branch || "—")}</td><td>${escapeHtml(student.room || "—")}</td><td>${escapeHtml(student.student_number || "—")}</td><td>${escapeHtml(student.student_id)}</td><td>${escapeHtml(student.full_name)}</td><td>${firstScanAt === null ? "—" : escapeHtml(displayTime(new Date(firstScanAt)))}</td><td><span class="badge ${status}">${statusLabel}</span></td></tr>`
    ).join("") : '<tr><td colspan="9">ไม่พบรายชื่อนักเรียนตามตัวกรอง</td></tr>';
  }

  function exportDailyAttendance() {
    if (!window.XLSX) {
      showToast("โหลดเครื่องมือสร้าง Excel ไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่", true);
      return;
    }
    if (!state.dailyAttendance) {
      showToast("กรุณาโหลดรายงานการมาเรียนก่อนส่งออก", true);
      return;
    }
    const rows = dailyAttendanceRowsForView();
    const counts = rows.reduce((summary, row) => {
      summary[row.status] = (summary[row.status] || 0) + 1;
      return summary;
    }, {});
    const sheetData = [
      ["สรุปการมาเรียนรายวัน"],
      [`วันที่ ${dateLabel(state.dailyAttendance.date)}`],
      ["นักเรียนทั้งหมด", rows.length, "มาปกติ", counts.normal || 0, "มาสาย", counts.late || 0,
        "ขาด", counts.absent || 0, "รอสรุปวันนี้", counts.pending || 0],
      [],
      ["ลำดับ", "ชั้นปี", "สาขา", "ห้อง", "เลขที่", "รหัสนักเรียน", "ชื่อ-นามสกุล", "เวลาเข้า", "สถานะ"],
      ...rows.map(({ student, statusLabel, firstScanAt }, index) => [
        index + 1, student.level || "", student.branch || "", student.room || "",
        student.student_number || "", student.student_id, student.full_name,
        firstScanAt === null ? "" : displayTime(new Date(firstScanAt)), statusLabel
      ])
    ];
    try {
      const sheet = window.XLSX.utils.aoa_to_sheet(sheetData);
      sheet["!cols"] = [
        { wch: 8 }, { wch: 12 }, { wch: 24 }, { wch: 12 }, { wch: 9 },
        { wch: 17 }, { wch: 30 }, { wch: 14 }, { wch: 17 }
      ];
      sheet["!autofilter"] = { ref: `A5:I${sheetData.length}` };
      const workbook = window.XLSX.utils.book_new();
      window.XLSX.utils.book_append_sheet(workbook, sheet, "การมาเรียนรายวัน");
      window.XLSX.writeFile(workbook, `daily-attendance-${state.dailyAttendance.date}.xlsx`);
    } catch (error) {
      showToast(`ส่งออก Excel ไม่สำเร็จ: ${error.message}`, true);
    }
  }

  function printDailyAttendance() {
    if (!state.dailyAttendance) {
      showToast("กรุณาโหลดรายงานการมาเรียนก่อนพิมพ์", true);
      return;
    }
    setActiveView("reports-view");
    const cleanup = () => document.body.classList.remove("print-daily-attendance");
    document.body.classList.add("print-daily-attendance");
    window.addEventListener("afterprint", cleanup, { once: true });
    window.print();
  }

  function historyQuery(from, to, search, offset, limit) {
    let query = db.from("scans").select("*", { count: "exact" }).order("scanned_at", { ascending: false });
    if (from) query = query.gte("scan_date", from);
    if (to) query = query.lte("scan_date", to);
    if (search) {
      const needle = search.toLocaleLowerCase();
      const matchingIds = state.students.filter((student) =>
        [student.student_id, student.student_number, student.full_name, student.branch, student.level, student.room, student.class_name]
          .some((value) => String(value || "").toLocaleLowerCase().includes(needle)))
        .map((student) => student.student_id);
      if (!matchingIds.length) return null;
      query = query.in("student_id", matchingIds);
    }
    return query.range(offset, offset + limit - 1);
  }

  async function renderHistory() {
    if (!state.settings) return;
    const requestId = ++state.historyRequest;
    const from = $("#history-from").value;
    const to = $("#history-to").value;
    const query = ($("#history-search").value || "").trim().toLocaleLowerCase();
    const offset = state.historyPage * state.historyPageSize;
    const request = historyQuery(from, to, query, offset, state.historyPageSize);
    if (!request) {
      state.historyTotal = 0;
      $("#history-table").innerHTML = '<tr><td colspan="7">ไม่พบประวัติการสแกน</td></tr>';
      updateHistoryPagination(0);
      return;
    }
    try {
      const result = await request;
      if (requestId !== state.historyRequest) return;
      const scans = requireSuccess(result) || [];
      state.historyTotal = result.count || 0;
      $("#history-table").innerHTML = scans.length ? scans.map((scan) => {
        const student = byStudentId(scan.student_id);
        return `<tr><td>${escapeHtml(dateTimeLabel(scan.scanned_at))}</td><td>${escapeHtml(scan.student_id)}</td><td>${escapeHtml(student?.full_name || "ไม่พบรายชื่อ")}</td><td>${escapeHtml(student?.class_name || "")}</td><td>${scan.scan_type === "departure" ? "ออก" : "เข้า"}</td><td>${escapeHtml(activityName(scan.activity_id))}</td><td><span class="badge ${scan.status}">${escapeHtml(scanStatusLabel(scan))}</span></td></tr>`;
      }).join("") : '<tr><td colspan="7">ไม่พบประวัติการสแกน</td></tr>';
      updateHistoryPagination(scans.length);
    } catch (error) {
      if (requestId === state.historyRequest) {
        $("#history-table").innerHTML = `<tr><td colspan="7">โหลดประวัติไม่สำเร็จ: ${escapeHtml(error.message)}</td></tr>`;
        updateHistoryPagination(0);
      }
    }
  }

  function updateHistoryPagination(pageLength) {
    const totalPages = Math.ceil(state.historyTotal / state.historyPageSize);
    $("#history-page-label").textContent = state.historyTotal
      ? `หน้า ${state.historyPage + 1} จาก ${totalPages} · ${state.historyTotal} รายการ`
      : "ไม่มีรายการ";
    $("#history-previous").disabled = state.historyPage === 0;
    $("#history-next").disabled = pageLength < state.historyPageSize ||
      (state.historyPage + 1) * state.historyPageSize >= state.historyTotal;
  }

  function renderActivityOptions() {
    const select = $("#scan-activity");
    const selected = select.value;
    select.innerHTML = '<option value="">เช็กชื่อประจำวัน</option>' + state.activities.map((activity) =>
      `<option value="${escapeHtml(activity.id)}">${escapeHtml(activity.name)}</option>`).join("");
    if (state.activities.some((activity) => activity.id === selected)) select.value = selected;
  }

  function renderActivities() {
    $("#activity-list").innerHTML = state.activities.length ? state.activities.map((activity) =>
      `<div class="manage-item activity-manage-item"><span>${escapeHtml(activity.name)}<small>${Number(activity.hours).toFixed(1)} ชั่วโมง</small></span><label class="activity-date-control"><span class="sr-only">วันจัดกิจกรรม ${escapeHtml(activity.name)}</span><input class="activity-date-input" data-id="${escapeHtml(activity.id)}" type="date" value="${escapeHtml(activity.activity_date || "")}" aria-label="วันจัดกิจกรรม ${escapeHtml(activity.name)}"></label><label class="activity-category-control"><span class="sr-only">หมวดกิจกรรม ${escapeHtml(activity.name)}</span><select class="activity-category-select" data-id="${escapeHtml(activity.id)}"><option value="unassigned"${activity.category === "unassigned" ? " selected" : ""}>ยังไม่จัดหมวด</option><option value="organization"${activity.category === "organization" ? " selected" : ""}>องค์การ/กิจกรรมโรงเรียน</option><option value="vocational"${activity.category === "vocational" ? " selected" : ""}>ชมรมวิชาชีพ</option></select></label><button class="row-action activity-delete" data-id="${escapeHtml(activity.id)}" type="button">ลบ</button></div>`
    ).join("") : '<p class="muted">ยังไม่มีกิจกรรม</p>';
  }

  function renderHolidays() {
    $("#holiday-list").innerHTML = state.holidays.length ? state.holidays.map((holiday) =>
      `<div class="manage-item"><span>${escapeHtml(holiday.label)}<small>${escapeHtml(dateLabel(holiday.holiday_date))}</small></span><button class="row-action holiday-delete" data-date="${escapeHtml(holiday.holiday_date)}" type="button">ลบ</button></div>`
    ).join("") : '<p class="muted">ยังไม่ได้กำหนดวันหยุด</p>';
  }

  function populateSettings() {
    const settings = state.settings;
    if (!settings) return;
    $("#period-start").value = settings.period_start;
    $("#period-end").value = settings.period_end;
    $("#cutoff-time").value = settings.cutoff_time.slice(0, 5);
    $("#dismissal-time").value = settings.dismissal_time.slice(0, 5);
    const weekdays = new Set(settings.weekdays || []);
    $$('input[name="weekday"]').forEach((input) => { input.checked = weekdays.has(Number(input.value)); });
    $("#require-days").checked = settings.require_days;
    $("#min-days").value = settings.min_days;
    $("#require-hours").checked = settings.require_hours;
    $("#min-hours").value = settings.min_hours;
    $("#require-activities").checked = settings.require_activities;
    $("#min-activities").value = settings.min_activities;
    $("#require-percent").checked = settings.require_percent;
    $("#min-percent").value = settings.min_percent;
  }

  function csvCell(value) {
    const text = String(value == null ? "" : value);
    return `"${text.replace(/"/g, '""')}"`;
  }

  function downloadCsv(filename, headers, rows) {
    const content = "\uFEFF" + [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let value = "";
    let quoted = false;
    const input = text.replace(/^\uFEFF/, "");
    for (let index = 0; index < input.length; index += 1) {
      const char = input[index];
      if (quoted && char === '"' && input[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (char === '"') {
        quoted = !quoted;
      } else if (!quoted && char === ",") {
        row.push(value.trim());
        value = "";
      } else if (!quoted && (char === "\n" || char === "\r")) {
        if (char === "\r" && input[index + 1] === "\n") index += 1;
        row.push(value.trim());
        if (row.some(Boolean)) rows.push(row);
        row = [];
        value = "";
      } else {
        value += char;
      }
    }
    row.push(value.trim());
    if (row.some(Boolean)) rows.push(row);
    if (quoted) throw new Error("ไฟล์ CSV มีเครื่องหมายอัญประกาศไม่ครบ");
    return rows;
  }

  async function handleScan(event) {
    event.preventDefault();
    const isKiosk = event.currentTarget.dataset.mode === "scanner";
    if (isKiosk && kioskScanInProgress) return;
    const input = isKiosk ? $("#kiosk-card-input") : $("#card-input");
    const resultSelector = isKiosk ? "#kiosk-scan-result" : "#scan-result";
    const cardUid = input.value.trim();
    if (!cardUid) return;
    if (isKiosk) {
      kioskScanInProgress = true;
      window.clearTimeout(kioskScanDebounceTimer);
      window.clearTimeout(kioskResetTimer);
      state.currentStudent = null;
      clearKioskLookup();
      renderKioskSummary();
    }
    setScanResult("กำลังตรวจสอบบัตร...", "", resultSelector, "checking");
    try {
      const lookup = await db.from("students")
        .select("student_id,student_number,full_name,branch,level,room,class_name,active")
        .eq("card_uid", cardUid).maybeSingle();
      const student = requireSuccess(lookup);
      if (!student || !student.active) {
        setScanResult(student ? `บัตรของ ${student.full_name} ถูกปิดใช้งาน` : "ไม่พบรหัสบัตรนี้ในรายชื่อนักเรียน", "error", resultSelector, student ? "inactive" : "unknown");
        return;
      }
      if (isKiosk) {
        state.currentStudent = student;
        renderKioskSummary();
      }
      const now = new Date();
      const scanDate = todayKey(now);
      const currentTime = localTime(now);
      let scanType = "arrival";
      if (isKiosk) {
        const existing = requireSuccess(await db.from("scans").select("scan_type,activity_id")
          .eq("student_id", student.student_id).eq("scan_date", scanDate));
        const hasArrival = existing.some((scan) => scan.scan_type === "arrival" && scan.activity_id === null);
        const hasDeparture = existing.some((scan) => scan.scan_type === "departure" && scan.activity_id === null);
        if (hasArrival && hasDeparture) {
          state.currentStudent = student;
          renderKioskSummary();
          setScanResult("วันนี้บันทึกเวลาเข้าและออกครบแล้ว", "warning", resultSelector, "complete");
          return;
        }
        if (hasArrival && currentTime < KIOSK_DEPARTURE_START_TIME) {
          setScanResult("ยังไม่สามารถบันทึกเวลาออกได้ กรุณาแตะหลัง 13:00 น.", "warning", resultSelector, "tooSoon");
          return;
        }
        scanType = hasArrival ? "departure" : "arrival";
      }
      const status = scanType === "departure"
        ? (currentTime < state.settings.dismissal_time.slice(0, 5) ? "early" : "normal")
        : (currentTime <= state.settings.cutoff_time.slice(0, 5) ? "normal" : "late");
      const result = await db.from("scans").insert({
        student_id: student.student_id,
        activity_id: isKiosk ? null : ($("#scan-activity").value || null),
        scan_date: scanDate,
        scanned_at: now.toISOString(),
        scan_type: scanType,
        status
      }).select("id").single();
      if (result.error) {
        if (result.error.code === "23505") {
          setScanResult(`${student.full_name} บันทึกการสแกนรายการนี้แล้ววันนี้`, "warning", resultSelector, "duplicate");
          return;
        }
        throw result.error;
      }
      state.currentStudent = student;
      const statusMessage = scanType === "departure"
        ? (status === "early" ? "ออกก่อนเวลา" : "ออกตามเวลา")
        : (status === "normal" ? "มาปกติ" : "มาสาย");
      setScanResult(`${student.full_name} · ${scanType === "departure" ? "บันทึกเวลาออกแล้ว" : "บันทึกเวลาเข้าแล้ว"} · ${statusMessage}`,
        status === "normal" ? "success" : "warning", resultSelector, status === "normal" ? scanType : status);
      try {
        await loadData();
      } catch (refreshError) {
        showToast("บันทึกแล้ว แต่โหลดสถิติไม่สำเร็จ", true);
      }
    } catch (error) {
      setScanResult(`บันทึกไม่สำเร็จ: ${error.message || "เกิดข้อผิดพลาด"}`, "error", resultSelector, "error");
    } finally {
      input.value = "";
      input.focus();
      if (isKiosk) {
        kioskScanInProgress = false;
        kioskResetTimer = window.setTimeout(() => {
          state.currentStudent = null;
          renderKioskSummary();
          setScanResult("พร้อมรับการสแกน", "", resultSelector);
        }, 2000);
      }
    }
  }

  async function handleLogin(event) {
    event.preventDefault();
    const message = $("#login-message");
    message.textContent = "กำลังเข้าสู่ระบบ...";
    let loginResult;
    try {
      loginResult = await db.auth.signInWithPassword({
        email: $("#login-email").value.trim(),
        password: $("#login-password").value
      });
    } catch (error) {
      message.textContent = `เชื่อมต่อระบบไม่สำเร็จ: ${error.message}`;
      return;
    }
    if (loginResult.error) {
      message.textContent = `เข้าสู่ระบบไม่สำเร็จ: ${loginResult.error.message}`;
      return;
    }
    message.textContent = "";
    try {
      const { data } = await db.auth.getUser();
      loadThemeSettings(data.user);
      sessionStorage.setItem("activity-app-mode", state.selectedMode);
      showAuthenticatedUser(data.user, state.selectedMode);
      await loadData();
      (state.selectedMode === "scanner" ? $("#kiosk-card-input") : $("#card-input")).focus();
    } catch (error) {
      showToast(`โหลดข้อมูลไม่สำเร็จ: ${error.message}`, true);
    }
  }

  async function handleStudentSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    try {
      const result = await db.from("students").insert({
        student_id: data.student_id.trim(),
        full_name: data.full_name.trim(),
        branch: data.branch.trim(),
        level: data.level.trim(),
        room: data.room.trim(),
        student_number: data.student_number.trim(),
        class_name: data.class_name.trim(),
        card_uid: data.card_uid.trim(),
        active: true
      });
      requireSuccess(result);
      form.reset();
      await loadData();
      showToast("เพิ่มรายชื่อนักเรียนแล้ว");
    } catch (error) {
      showToast(`เพิ่มรายชื่อไม่สำเร็จ: ${error.message}`, true);
    }
  }

  async function handleStudentImport(event) {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const rows = parseCsv(await file.text());
      const headers = rows.shift().map((header) => header.trim().toLowerCase());
      const required = ["student_id", "full_name", "class_name", "card_uid"];
      const optional = ["branch", "level", "room", "student_number"];
      const indexes = Object.fromEntries([...required, ...optional].map((name) => [name, headers.indexOf(name)]));
      if (required.some((name) => indexes[name] < 0)) {
        throw new Error("หัวคอลัมน์ต้องเป็น student_id, full_name, class_name, card_uid");
      }
      const students = rows.map((row) => ({
        student_id: (row[indexes.student_id] || "").trim(),
        full_name: (row[indexes.full_name] || "").trim(),
        branch: indexes.branch >= 0 ? (row[indexes.branch] || "").trim() : "",
        level: indexes.level >= 0 ? (row[indexes.level] || "").trim() : "",
        room: indexes.room >= 0 ? (row[indexes.room] || "").trim() : "",
        student_number: indexes.student_number >= 0 ? (row[indexes.student_number] || "").trim() : "",
        class_name: (row[indexes.class_name] || "").trim(),
        card_uid: (row[indexes.card_uid] || "").trim(),
        active: true
      })).filter((student) => student.student_id && student.full_name && student.card_uid);
      if (!students.length) throw new Error("ไม่พบรายชื่อนักเรียนที่มีข้อมูลครบ");
      requireSuccess(await db.from("students").upsert(students, { onConflict: "student_id" }));
      await loadData();
      showToast(`นำเข้าหรือปรับปรุงรายชื่อ ${students.length} รายการแล้ว`);
    } catch (error) {
      showToast(`นำเข้า CSV ไม่สำเร็จ: ${error.message}`, true);
    } finally {
      event.target.value = "";
    }
  }

  async function handleSettingsSave(event) {
    event.preventDefault();
    const weekdays = $$('input[name="weekday"]:checked').map((input) => Number(input.value));
    if (!weekdays.length) {
      showToast("เลือกวันทำการอย่างน้อยหนึ่งวัน", true);
      return;
    }
    const periodStart = $("#period-start").value;
    const periodEnd = $("#period-end").value;
    if (periodStart > periodEnd) {
      showToast("วันเริ่มภาคเรียนต้องไม่หลังวันสิ้นสุดภาคเรียน", true);
      return;
    }
    if ($("#dismissal-time").value <= $("#cutoff-time").value) {
      showToast("เวลาเลิกเรียนต้องอยู่หลังเวลาสิ้นสุดสถานะปกติ", true);
      return;
    }
    const settings = {
      id: 1,
      period_start: periodStart,
      period_end: periodEnd,
      cutoff_time: $("#cutoff-time").value,
      dismissal_time: $("#dismissal-time").value,
      weekdays,
      require_days: $("#require-days").checked,
      min_days: Number($("#min-days").value),
      require_hours: $("#require-hours").checked,
      min_hours: Number($("#min-hours").value),
      require_activities: $("#require-activities").checked,
      min_activities: Number($("#min-activities").value),
      require_percent: $("#require-percent").checked,
      min_percent: Number($("#min-percent").value),
      updated_at: new Date().toISOString()
    };
    if (![settings.require_days, settings.require_hours, settings.require_activities, settings.require_percent].some(Boolean)) {
      showToast("เปิดใช้เกณฑ์การผ่านอย่างน้อยหนึ่งข้อ", true);
      return;
    }
    try {
      requireSuccess(await db.from("app_settings").upsert(settings, { onConflict: "id" }));
      await loadData();
      showToast("บันทึกเกณฑ์และปฏิทินแล้ว");
    } catch (error) {
      showToast(`บันทึกการตั้งค่าไม่สำเร็จ: ${error.message}`, true);
    }
  }

  async function handleHolidaySubmit(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      requireSuccess(await db.from("holidays").upsert({
        holiday_date: data.holiday_date,
        label: data.label.trim()
      }, { onConflict: "holiday_date" }));
      event.currentTarget.reset();
      await loadData();
      showToast("บันทึกวันหยุดแล้ว");
    } catch (error) {
      showToast(`บันทึกวันหยุดไม่สำเร็จ: ${error.message}`, true);
    }
  }

  async function handleActivitySubmit(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      requireSuccess(await db.from("activities").insert({
        name: data.name.trim(), activity_date: data.activity_date || null,
        hours: Number(data.hours), category: data.category
      }));
      event.currentTarget.reset();
      await loadData();
      showToast("เพิ่มกิจกรรมแล้ว");
    } catch (error) {
      showToast(`เพิ่มกิจกรรมไม่สำเร็จ: ${error.message}`, true);
    }
  }

  function exportStudents() {
    downloadCsv("students.csv", ["student_id", "full_name", "branch", "level", "room", "student_number", "class_name", "card_uid", "active"],
      state.students.map((student) => [student.student_id, student.full_name, student.branch, student.level, student.room,
        student.student_number, student.class_name, student.card_uid, student.active ? "true" : "false"]));
  }

  function exportReports() {
    if (!window.XLSX) {
      showToast("โหลดเครื่องมือสร้าง Excel ไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่", true);
      return;
    }
    const rows = reportRows();
    const sheetData = [
      ["สรุปผลการประเมินกิจกรรม"],
      [`ภาคเรียน ${dateLabel(state.settings.period_start)} ถึง ${dateLabel(state.settings.period_end)}`],
      [`เกณฑ์รายหมวด: ผ่านตั้งแต่ 60%, เกือบผ่าน 50–ต่ำกว่า 60%, ไม่ผ่านต่ำกว่า 50%; ผลรวมเกือบผ่านเมื่อทุกหมวดตั้งแต่ 50% แต่ยังมีหมวดต่ำกว่า 60%; พยากรณ์สมมติเข้าร่วม ${state.forecastRate}% ของโอกาสที่เหลือ; วันจัดกิจกรรมที่ไม่ระบุจะถูกแจ้งเป็นข้อมูลไม่ครบ`],
      ["ลำดับ", "รหัสนักเรียน", "เลขที่", "ชื่อ-นามสกุล", "สาขา", "ชั้นปี", "ห้อง",
        "เข้าแถว (%)", "ผลเข้าแถว", "องค์การ/กิจกรรมโรงเรียน (%)", "ผลองค์การฯ",
        "ชมรมวิชาชีพ (%)", "ผลชมรม", "ผลรวม", "พยากรณ์เข้าแถว", "พยากรณ์องค์การฯ",
        "พยากรณ์ชมรม", "ผลรวมคาดการณ์"],
      ...rows.map((row, index) => [
        index + 1, row.student.student_id, row.student.student_number || "",
        row.student.full_name, row.student.branch || "", row.student.level || "", row.student.room || "",
        row.attendance.percent === null ? "" : row.attendance.percent / 100, row.attendance.label,
        row.organization.percent === null ? "" : row.organization.percent / 100, row.organization.label,
        row.vocational.percent === null ? "" : row.vocational.percent / 100, row.vocational.label,
        row.overall.label,
        `${row.forecast.categories.attendance.label}${row.forecast.categories.attendance.percent === null ? "" : ` (${row.forecast.categories.attendance.percent.toFixed(1)}%)`}`,
        `${row.forecast.categories.organization.label}${row.forecast.categories.organization.percent === null ? "" : ` (${row.forecast.categories.organization.percent.toFixed(1)}%)`}`,
        `${row.forecast.categories.vocational.label}${row.forecast.categories.vocational.percent === null ? "" : ` (${row.forecast.categories.vocational.percent.toFixed(1)}%)`}`,
        row.forecast.overall.label
      ])
    ];
    const sheet = window.XLSX.utils.aoa_to_sheet(sheetData);
    sheet["!cols"] = [
      { wch: 7 }, { wch: 16 }, { wch: 8 }, { wch: 30 }, { wch: 22 }, { wch: 12 }, { wch: 10 },
      { wch: 13 }, { wch: 18 }, { wch: 22 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 12 },
      { wch: 24 }, { wch: 24 }, { wch: 24 }, { wch: 24 }
    ];
    sheet["!autofilter"] = { ref: `A4:R${sheetData.length}` };
    for (let rowIndex = 4; rowIndex < sheetData.length; rowIndex += 1) {
      [7, 9, 11].forEach((columnIndex) => {
        const cell = sheet[window.XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex })];
        if (cell && typeof cell.v === "number") cell.z = "0.0%";
      });
    }
    const workbook = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(workbook, sheet, "สรุปผล");
    try {
      window.XLSX.writeFile(workbook, `activity-assessment-${todayKey(new Date())}.xlsx`);
    } catch (error) {
      showToast(`ส่งออก Excel ไม่สำเร็จ: ${error.message}`, true);
    }
  }

  async function exportHistory() {
    const from = $("#history-from").value;
    const to = $("#history-to").value;
    const query = ($("#history-search").value || "").trim().toLocaleLowerCase();
    const rows = [];
    const pageSize = 1000;
    try {
      for (let offset = 0; ; offset += pageSize) {
        const request = historyQuery(from, to, query, offset, pageSize);
        if (!request) break;
        const scans = requireSuccess(await request) || [];
        scans.forEach((scan) => {
          const student = byStudentId(scan.student_id);
          rows.push([scan.scan_date, scan.scanned_at, scan.scan_type === "departure" ? "ออก" : "เข้า",
            scan.student_id, student?.full_name || "", student?.class_name || "", activityName(scan.activity_id), scanStatusLabel(scan)]);
        });
        if (scans.length < pageSize) break;
      }
      downloadCsv("scan-history.csv", ["scan_date", "scanned_at", "scan_type", "student_id", "full_name", "class_name", "activity", "status"], rows);
    } catch (error) {
      showToast(`ส่งออกประวัติไม่สำเร็จ: ${error.message}`, true);
    }
  }

  function attachEvents() {
    window.addEventListener("offline", () => showConnection(false));
    window.addEventListener("online", checkConnection);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) checkConnection();
    });
    window.addEventListener("resize", () => renderAttendanceTrend());
    if (window.ResizeObserver) {
      const observer = new ResizeObserver(() => {
        if (document.body.classList.contains("kiosk-mode")) renderAttendanceTrend();
      });
      observer.observe($(".kiosk-attendance-trend [data-trend-plot]"));
      const adminTrend = $("#scan-view [data-attendance-trend]");
      const adminPlot = adminTrend.querySelector("[data-trend-plot]");
      new ResizeObserver(() => {
        if (adminPlot.clientWidth) renderAttendanceTrend(adminTrend);
      }).observe(adminPlot);
    }
    $$(".mode-card").forEach((button) => button.addEventListener("click", () => selectMode(button.dataset.mode)));
    $("#back-to-entry").addEventListener("click", () => {
      loginView.classList.add("hidden");
      entryView.classList.remove("hidden");
      $("#login-message").textContent = "";
    });
    $("#login-form").addEventListener("submit", handleLogin);
    $("#scan-form").addEventListener("submit", handleScan);
    $("#kiosk-scan-form").addEventListener("submit", handleScan);
    $("#kiosk-card-input").addEventListener("input", scheduleKioskScan);
    $("#kiosk-card-input").addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        $("#kiosk-scan-form").requestSubmit();
      }
    });
    $("#kiosk-lookup-form").addEventListener("submit", handleKioskLookup);
    $("#kiosk-lookup-clear").addEventListener("click", clearKioskLookup);
    ["#dashboard-month", "#kiosk-dashboard-month"].forEach((selector) => {
      $(selector).addEventListener("change", async (event) => {
        try {
          await loadDashboardMonth(event.currentTarget.value);
        } catch (error) {
          showToast(`โหลดสถิติรายเดือนไม่สำเร็จ: ${error.message}`, true);
        }
      });
    });
    $$("[data-trend-refresh]").forEach((button) => {
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          await loadAttendanceTrend(button.closest("[data-attendance-trend]"));
        } catch (error) {
          showToast(`โหลดสถิติรายวันไม่สำเร็จ: ${error.message}`, true);
        } finally {
          button.disabled = false;
        }
      });
    });
    $("#attendance-report-run").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await loadAttendanceReport();
      } catch (error) {
        showToast(`โหลดสรุปการเข้าเรียนไม่สำเร็จ: ${error.message}`, true);
      } finally {
        button.disabled = false;
      }
    });
    ["#attendance-report-branch", "#attendance-report-level", "#attendance-report-room"].forEach((selector) => {
      $(selector).addEventListener("change", renderAttendanceReport);
    });
    $("#attendance-report-risk").addEventListener("change", renderAttendanceReport);
    $("#attendance-report-search").addEventListener("input", renderAttendanceReport);
    $("#daily-attendance-run").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await loadDailyAttendanceReport();
      } catch (error) {
        showToast(`โหลดรายงานการมาเรียนไม่สำเร็จ: ${error.message}`, true);
      } finally {
        button.disabled = false;
      }
    });
    ["#daily-attendance-level", "#daily-attendance-branch", "#daily-attendance-room"].forEach((selector) => {
      $(selector).addEventListener("change", renderDailyAttendanceReport);
    });
    $("#daily-attendance-export").addEventListener("click", exportDailyAttendance);
    $("#daily-attendance-print").addEventListener("click", printDailyAttendance);
    ["#kiosk-forecast-rate", "#report-forecast-rate"].forEach((selector) => {
      $(selector).addEventListener("change", (event) => {
        state.forecastRate = Number(event.currentTarget.value);
        $("#kiosk-forecast-rate").value = String(state.forecastRate);
        $("#report-forecast-rate").value = String(state.forecastRate);
        renderReports();
        renderAttendanceReport();
        if (state.lookupStudentId) renderKioskLookup();
      });
    });
    $("#student-form").addEventListener("submit", handleStudentSubmit);
    $("#student-csv").addEventListener("change", handleStudentImport);
    $("#settings-form").addEventListener("submit", handleSettingsSave);
    $("#holiday-form").addEventListener("submit", handleHolidaySubmit);
    $("#activity-form").addEventListener("submit", handleActivitySubmit);
    $("#student-search").addEventListener("input", renderStudents);
    $("#report-search").addEventListener("input", renderReports);
    $$(".report-filter-button").forEach((button) => button.addEventListener("click", () => {
      $$(".report-filter-button").forEach((filterButton) => {
        const active = filterButton === button;
        filterButton.classList.toggle("active", active);
        filterButton.setAttribute("aria-pressed", String(active));
      });
      renderReports();
    }));
    $("#history-search").addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        state.historyPage = 0;
        renderHistory();
      }
    });
    $("#history-previous").addEventListener("click", () => {
      if (state.historyPage > 0) {
        state.historyPage -= 1;
        renderHistory();
      }
    });
    $("#history-next").addEventListener("click", () => {
      if ((state.historyPage + 1) * state.historyPageSize < state.historyTotal) {
        state.historyPage += 1;
        renderHistory();
      }
    });
    $("#history-filter").addEventListener("click", () => {
      state.historyPage = 0;
      renderHistory();
    });
    $("#student-export").addEventListener("click", exportStudents);
    $("#report-export").addEventListener("click", exportReports);
    $("#report-print").addEventListener("click", () => window.print());
    $("#report-refresh").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await loadData();
        showToast("อัปเดตข้อมูลรายงานแล้ว");
      } catch (error) {
        showToast(`อัปเดตข้อมูลไม่สำเร็จ: ${error.message}`, true);
      } finally {
        button.disabled = false;
      }
    });
    $("#history-export").addEventListener("click", exportHistory);
    $$(".tab").forEach((tab) => tab.addEventListener("click", () => setActiveView(tab.dataset.view)));
    $$("[data-go]").forEach((button) => button.addEventListener("click", () => setActiveView(button.dataset.go)));
    $("#logout-button").addEventListener("click", async () => {
      try {
        const { error } = await db.auth.signOut();
        if (error) showToast(`ออกจากระบบไม่สำเร็จ: ${error.message}`, true);
        else {
          sessionStorage.removeItem("activity-app-mode");
          window.location.reload();
        }
      } catch (error) {
        showToast(`ออกจากระบบไม่สำเร็จ: ${error.message}`, true);
      }
    });
    $("#students-table").addEventListener("click", async (event) => {
      const button = event.target.closest(".student-toggle");
      if (!button) return;
      try {
        requireSuccess(await db.from("students").update({ active: button.dataset.active !== "true" }).eq("student_id", button.dataset.id));
        await loadData();
        showToast("ปรับสถานะนักเรียนแล้ว");
      } catch (error) {
        showToast(`ปรับสถานะไม่สำเร็จ: ${error.message}`, true);
      }
    });
    $("#holiday-list").addEventListener("click", async (event) => {
      const button = event.target.closest(".holiday-delete");
      if (!button || !window.confirm("ลบวันหยุดนี้หรือไม่?")) return;
      try {
        requireSuccess(await db.from("holidays").delete().eq("holiday_date", button.dataset.date));
        await loadData();
        showToast("ลบวันหยุดแล้ว");
      } catch (error) {
        showToast(`ลบวันหยุดไม่สำเร็จ: ${error.message}`, true);
      }
    });
    $("#activity-list").addEventListener("click", async (event) => {
      const button = event.target.closest(".activity-delete");
      if (!button || !window.confirm("ลบกิจกรรมนี้หรือไม่? หากมีประวัติการสแกนที่ใช้อ้างอิง ระบบจะป้องกันการลบ")) return;
      try {
        requireSuccess(await db.from("activities").delete().eq("id", button.dataset.id));
        await loadData();
        showToast("ลบกิจกรรมแล้ว");
      } catch (error) {
        showToast(`ลบกิจกรรมไม่สำเร็จ: ${error.message}`, true);
      }
    });
    $("#activity-list").addEventListener("change", async (event) => {
      const dateInput = event.target.closest(".activity-date-input");
      if (dateInput) {
        const activity = state.activities.find((item) => item.id === dateInput.dataset.id);
        if (!activity || (dateInput.value || "") === (activity.activity_date || "")) return;
        dateInput.disabled = true;
        try {
          requireSuccess(await db.from("activities").update({
            activity_date: dateInput.value || null
          }).eq("id", activity.id));
          await loadData();
          showToast(`บันทึกวันจัดกิจกรรม “${activity.name}” แล้ว`);
        } catch (error) {
          dateInput.disabled = false;
          dateInput.value = activity.activity_date || "";
          showToast(`บันทึกวันจัดกิจกรรมไม่สำเร็จ: ${error.message}`, true);
        }
        return;
      }
      const select = event.target.closest(".activity-category-select");
      if (!select) return;
      const activity = state.activities.find((item) => item.id === select.dataset.id);
      if (!activity || select.value === activity.category) return;
      select.disabled = true;
      try {
        requireSuccess(await db.from("activities").update({ category: select.value }).eq("id", activity.id));
        await loadData();
        showToast(`กำหนดหมวด “${activity.name}” แล้ว`);
      } catch (error) {
        select.disabled = false;
        select.value = activity.category || "unassigned";
        showToast(`กำหนดหมวดกิจกรรมไม่สำเร็จ: ${error.message}`, true);
      }
    });
  }

  async function start() {
    loadThemeSettings(null);
    attachEvents();
    attachThemeEvents();
    updateKioskClock();
    window.setInterval(updateKioskClock, 1000);
    if (!ready || !clientFactory) {
      $("#login-message").textContent = "ยังไม่ได้ตั้งค่า Supabase: แก้ไข config.js และใส่ URL กับ publishable/anon key";
      $("#login-form").querySelectorAll("input,button").forEach((element) => { element.disabled = true; });
      return;
    }
    try {
      const { data, error } = await db.auth.getSession();
      if (error) throw error;
      if (data.session) {
        loadThemeSettings(data.session.user);
        const savedMode = sessionStorage.getItem("activity-app-mode");
        const mode = savedMode === "scanner" ? "scanner" : "admin";
        showAuthenticatedUser(data.session.user, mode);
        await loadData();
      }
    } catch (error) {
      showToast(`เชื่อมต่อระบบไม่สำเร็จ: ${error.message}`, true);
    }
  }

  start();
})();
