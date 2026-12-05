(() => {
    "use strict";

    const MAX_BACKUP_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
    const MAX_ITEM_COUNT = 5000;
    const MAX_ITEM_TEXT_LENGTH = 500;
    const DATE_REGEX = /^(\d{4}-\d{2}-\d{2})?$/;
    const INT_STRING_REGEX = /^-?\d{1,12}$/;
    const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

    let pendingRestore = null;
    let alertTimerId = null;

    const pad2 = (n) => String(n).padStart(2, "0");

    const formatLocalIsoTimestamp = (date) => {
        const tzOffsetMin = -date.getTimezoneOffset();
        const sign = tzOffsetMin >= 0 ? "+" : "-";
        const absMin = Math.abs(tzOffsetMin);
        const offsetH = pad2(Math.floor(absMin / 60));
        const offsetM = pad2(absMin % 60);

        return (
            `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}` +
            `T${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}` +
            `${sign}${offsetH}:${offsetM}`
        );
    };

    const generateBackupFilename = (date = new Date()) => {
        const y = date.getFullYear();
        const mo = pad2(date.getMonth() + 1);
        const d = pad2(date.getDate());
        const h = pad2(date.getHours());
        const mi = pad2(date.getMinutes());
        const s = pad2(date.getSeconds());
        return `paytemp_backup_${y}${mo}${d}_${h}${mi}${s}.json`;
    };

    const buildBackupPayload = (itemsMap, date = new Date()) => {
        const sortedIds = Object.keys(itemsMap).sort((a, b) => Number(a) - Number(b));
        const itemsObj = {};
        for (const id of sortedIds) {
            const entry = itemsMap[id];
            itemsObj[id] = {
                date: entry.date,
                item: entry.item,
                value: entry.value,
                isPayed: entry.isPayed
            };
        }
        return {
            app: "paytemp",
            version: 1,
            exportedAt: formatLocalIsoTimestamp(date),
            itemCount: sortedIds.length,
            items: itemsObj
        };
    };

    const isPlainObject = (val) => {
        return val !== null && typeof val === "object" && !Array.isArray(val);
    };

    const isValidDateString = (val) => {
        if (typeof val !== "string" || !DATE_REGEX.test(val)) {
            return false;
        }
        if (val === "") {
            return true;
        }
        const [y, m, d] = val.split("-").map((part) => Number.parseInt(part, 10));
        const parsed = new Date(Date.UTC(y, m - 1, d));
        return (
            parsed.getUTCFullYear() === y &&
            parsed.getUTCMonth() === m - 1 &&
            parsed.getUTCDate() === d
        );
    };

    const parseStrictInteger = (val) => {
        if (typeof val === "number") {
            if (!Number.isInteger(val) || !Number.isSafeInteger(val)) {
                return null;
            }
            return val;
        }
        if (typeof val === "string" && INT_STRING_REGEX.test(val.trim())) {
            const num = Number.parseInt(val.trim(), 10);
            return Number.isSafeInteger(num) ? num : null;
        }
        return null;
    };

    const parseAndValidateBackup = (jsonText) => {
        if (typeof jsonText !== "string") {
            throw new Error("ファイル内容を読み取れませんでした。");
        }

        let parsed;
        try {
            parsed = JSON.parse(jsonText);
        } catch (_err) {
            throw new Error("JSON 形式として解析できませんでした。正しいバックアップファイルを選択してください。");
        }

        if (!isPlainObject(parsed)) {
            throw new Error("バックアップデータの形式が不正です（オブジェクトではありません）。");
        }

        let rawItems;
        let exportedAt = null;

        const hasEnvelopeShape =
            Object.prototype.hasOwnProperty.call(parsed, "items") &&
            (Object.prototype.hasOwnProperty.call(parsed, "app") ||
                Object.prototype.hasOwnProperty.call(parsed, "version"));

        if (hasEnvelopeShape) {
            if (Object.prototype.hasOwnProperty.call(parsed, "app") && parsed.app !== "paytemp") {
                throw new Error("PayTemp のバックアップファイルではありません。");
            }
            if (Object.prototype.hasOwnProperty.call(parsed, "version") && parsed.version !== 1) {
                throw new Error(`未対応のバックアップバージョンです（version: ${String(parsed.version)}）。`);
            }
            if (!isPlainObject(parsed.items)) {
                throw new Error("バックアップ内の items データが不正です。");
            }
            rawItems = parsed.items;
            if (typeof parsed.exportedAt === "string" && parsed.exportedAt.length <= 64) {
                exportedAt = parsed.exportedAt;
            }
        } else {
            rawItems = parsed;
        }

        for (const forbidden of FORBIDDEN_KEYS) {
            if (Object.prototype.hasOwnProperty.call(rawItems, forbidden)) {
                throw new Error("不正なキーが含まれているため、読み込みを中止しました。");
            }
        }

        const keys = Object.keys(rawItems);
        if (keys.length > MAX_ITEM_COUNT) {
            throw new Error(`件数が上限（${MAX_ITEM_COUNT}件）を超えています。`);
        }

        const validatedItems = Object.create(null);
        const isValidId = window.PayTempApp
            ? window.PayTempApp.isValidPayItemId
            : (k) => typeof k === "string" && /^\d{1,16}$/.test(k);

        for (const id of keys) {
            if (!isValidId(id)) {
                throw new Error(`不正な項目IDが含まれています: ${id.slice(0, 32)}`);
            }
            const raw = rawItems[id];
            if (!isPlainObject(raw)) {
                throw new Error(`ID ${id} のデータ構造が不正です。`);
            }
            if (!isValidDateString(raw.date)) {
                throw new Error(`ID ${id} の日付（date）が不正です。`);
            }
            if (typeof raw.item !== "string" || raw.item.length > MAX_ITEM_TEXT_LENGTH) {
                throw new Error(`ID ${id} の品目（item）が不正です。`);
            }
            const safeValue = parseStrictInteger(raw.value);
            if (safeValue === null) {
                throw new Error(`ID ${id} の金額（value）が不正です。`);
            }
            if (raw.isPayed !== "" && raw.isPayed !== "checked") {
                throw new Error(`ID ${id} の精算状態（isPayed）が不正です。`);
            }

            validatedItems[id] = {
                date: raw.date,
                item: raw.item,
                value: safeValue,
                isPayed: raw.isPayed
            };
        }

        return {
            items: validatedItems,
            itemCount: keys.length,
            exportedAt
        };
    };

    const showStatusAlert = (message, level = "info") => {
        const container = document.getElementById("status-alert-area");
        if (!container) {
            return;
        }
        if (alertTimerId !== null) {
            clearTimeout(alertTimerId);
            alertTimerId = null;
        }

        const validLevels = new Set(["success", "info", "warning", "danger"]);
        const alertLevel = validLevels.has(level) ? level : "info";

        const alertEl = document.createElement("div");
        alertEl.className = `alert alert-${alertLevel} status-alert-inner`;
        alertEl.setAttribute("role", "alert");

        const textSpan = document.createElement("span");
        textSpan.textContent = message;

        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "status-alert-close";
        closeBtn.setAttribute("aria-label", "通知を閉じる");
        closeBtn.textContent = "×";
        closeBtn.addEventListener("click", () => {
            container.textContent = "";
        });

        alertEl.appendChild(textSpan);
        alertEl.appendChild(closeBtn);
        container.textContent = "";
        container.appendChild(alertEl);

        if (alertLevel === "success" || alertLevel === "info") {
            alertTimerId = setTimeout(() => {
                container.textContent = "";
                alertTimerId = null;
            }, 6000);
        }
    };

    const triggerDownload = (jsonStr, filename) => {
        const blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = filename;
        anchor.rel = "noopener";
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    const prepareBackupData = () => {
        const itemsMap = window.PayTempApp.getAllPayItems();
        const count = Object.keys(itemsMap).length;
        if (count === 0) {
            const proceed = window.confirm("現在保存されている立替データが0件です。空のバックアップを作成しますか？");
            if (!proceed) {
                return null;
            }
        }
        const now = new Date();
        const filename = generateBackupFilename(now);
        const payload = buildBackupPayload(itemsMap, now);
        const jsonStr = JSON.stringify(payload, null, 2);
        return { filename, jsonStr, count };
    };

    const handleShareBackup = async () => {
        const prepared = prepareBackupData();
        if (!prepared) {
            return;
        }
        const { filename, jsonStr } = prepared;

        // 1. Mobile / OS Share Sheet (Google Drive app etc.)
        if (typeof File === "function" && typeof navigator.share === "function") {
            const file = new File([jsonStr], filename, { type: "application/json" });
            if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
                try {
                    await navigator.share({
                        files: [file],
                        title: "PayTemp バックアップ",
                        text: `PayTemp バックアップ (${filename})`
                    });
                    showStatusAlert(`共有メニューからバックアップを送信しました: ${filename}`, "success");
                    return;
                } catch (err) {
                    if (err && err.name === "AbortError") {
                        showStatusAlert("バックアップの共有をキャンセルしました。", "info");
                        return;
                    }
                    // Fall through to save picker / download if share fails
                }
            }
        }

        // 2. Desktop File System Access API (allows selecting Google Drive synced folder directly)
        if (typeof window.showSaveFilePicker === "function") {
            try {
                const handle = await window.showSaveFilePicker({
                    suggestedName: filename,
                    types: [
                        {
                            description: "JSON バックアップファイル",
                            accept: { "application/json": [".json"] }
                        }
                    ]
                });
                const writable = await handle.createWritable();
                await writable.write(jsonStr);
                await writable.close();
                showStatusAlert(`バックアップを保存しました: ${handle.name || filename}`, "success");
                return;
            } catch (err) {
                if (err && err.name === "AbortError") {
                    showStatusAlert("バックアップの保存をキャンセルしました。", "info");
                    return;
                }
                // Fall through to download
            }
        }

        // 3. Universal fallback: standard download
        triggerDownload(jsonStr, filename);
        showStatusAlert(
            `この環境は直接共有に非対応のため、端末に保存しました（${filename}）。Google Drive へアップロードして保管してください。`,
            "info"
        );
    };

    const handleDownloadBackup = () => {
        const prepared = prepareBackupData();
        if (!prepared) {
            return;
        }
        const { filename, jsonStr } = prepared;
        triggerDownload(jsonStr, filename);
        showStatusAlert(`端末にバックアップを保存しました: ${filename}`, "success");
    };

    const formatDisplayDate = (isoStr) => {
        if (!isoStr) {
            return "不明";
        }
        const parsed = new Date(isoStr);
        if (Number.isNaN(parsed.getTime())) {
            return isoStr;
        }
        return (
            `${parsed.getFullYear()}/${pad2(parsed.getMonth() + 1)}/${pad2(parsed.getDate())} ` +
            `${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}:${pad2(parsed.getSeconds())}`
        );
    };

    const openRestoreModal = (filename, parsedBackup) => {
        const modal = document.getElementById("restore-modal");
        if (!modal) {
            return;
        }
        const currentCount = Object.keys(window.PayTempApp.getAllPayItems()).length;

        const filenameEl = document.getElementById("restore-meta-filename");
        const dateEl = document.getElementById("restore-meta-date");
        const countEl = document.getElementById("restore-meta-count");
        const currentEl = document.getElementById("restore-meta-current");
        const overwriteRadio = modal.querySelector('input[name="restore-mode"][value="overwrite"]');

        if (filenameEl) {
            filenameEl.textContent = filename;
        }
        if (dateEl) {
            dateEl.textContent = formatDisplayDate(parsedBackup.exportedAt);
        }
        if (countEl) {
            countEl.textContent = `${parsedBackup.itemCount} 件`;
        }
        if (currentEl) {
            currentEl.textContent = `${currentCount} 件`;
        }
        if (overwriteRadio) {
            overwriteRadio.checked = true;
        }

        pendingRestore = {
            filename,
            items: parsedBackup.items,
            itemCount: parsedBackup.itemCount
        };
        modal.hidden = false;

        const confirmBtn = document.getElementById("restore-modal-confirm");
        if (confirmBtn) {
            confirmBtn.focus();
        }
    };

    const closeRestoreModal = () => {
        const modal = document.getElementById("restore-modal");
        if (modal) {
            modal.hidden = true;
        }
        pendingRestore = null;
    };

    const executePendingRestore = () => {
        if (!pendingRestore) {
            return;
        }
        const modal = document.getElementById("restore-modal");
        const selectedRadio = modal
            ? modal.querySelector('input[name="restore-mode"]:checked')
            : null;
        const mode = selectedRadio && selectedRadio.value === "merge" ? "merge" : "overwrite";
        const { filename, items } = pendingRestore;

        try {
            const result = window.PayTempApp.restorePayItems(items, mode);
            closeRestoreModal();
            const modeLabel = mode === "merge" ? "マージ復元" : "上書き復元";
            showStatusAlert(
                `${modeLabel}が完了しました（ファイル: ${filename} / 取り込み: ${result.importedCount}件 / 合計: ${result.totalCount}件）。`,
                "success"
            );
        } catch (err) {
            closeRestoreModal();
            const reason = err && err.name === "QuotaExceededError"
                ? "ブラウザの保存容量上限を超えたため、復元に失敗しました（元のデータは維持されています）。"
                : `復元に失敗しました: ${err && err.message ? err.message : "不明なエラー"}`;
            showStatusAlert(reason, "danger");
        }
    };

    const handleRestoreFileSelected = async (event) => {
        const input = event.target;
        const file = input.files && input.files[0];
        // Reset value immediately so selecting the same file again still fires change
        input.value = "";

        if (!file) {
            return;
        }
        if (file.size > MAX_BACKUP_FILE_BYTES) {
            showStatusAlert("ファイルサイズが上限（2MB）を超えているため読み込めません。", "danger");
            return;
        }

        try {
            const text = await file.text();
            const validated = parseAndValidateBackup(text);
            openRestoreModal(file.name, validated);
        } catch (err) {
            showStatusAlert(
                err && err.message ? err.message : "バックアップファイルの読み込みに失敗しました。",
                "danger"
            );
        }
    };

    const initDropdownAndRestoreUI = () => {
        const toggleBtn = document.getElementById("menu-toggle-btn");
        const menuEl = document.getElementById("main-dropdown-menu");
        const shareBtn = document.getElementById("btn-backup-share");
        const downloadBtn = document.getElementById("btn-backup-download");
        const restoreBtn = document.getElementById("btn-restore-backup");
        const fileInput = document.getElementById("restore-file-input");

        const modal = document.getElementById("restore-modal");
        const modalCloseBtn = document.getElementById("restore-modal-close");
        const modalCancelBtn = document.getElementById("restore-modal-cancel");
        const modalConfirmBtn = document.getElementById("restore-modal-confirm");

        const closeMenu = () => {
            if (!menuEl || !toggleBtn) {
                return;
            }
            menuEl.hidden = true;
            toggleBtn.setAttribute("aria-expanded", "false");
        };

        const toggleMenu = () => {
            if (!menuEl || !toggleBtn) {
                return;
            }
            const willOpen = menuEl.hidden;
            menuEl.hidden = !willOpen;
            toggleBtn.setAttribute("aria-expanded", String(willOpen));
        };

        if (toggleBtn && menuEl) {
            toggleBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                toggleMenu();
            });

            document.addEventListener("click", (e) => {
                if (!menuEl.hidden && !menuEl.contains(e.target) && e.target !== toggleBtn) {
                    closeMenu();
                }
            });
        }

        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
                if (modal && !modal.hidden) {
                    closeRestoreModal();
                } else {
                    closeMenu();
                }
            }
        });

        if (shareBtn) {
            shareBtn.addEventListener("click", () => {
                closeMenu();
                handleShareBackup();
            });
        }

        if (downloadBtn) {
            downloadBtn.addEventListener("click", () => {
                closeMenu();
                handleDownloadBackup();
            });
        }

        if (restoreBtn && fileInput) {
            restoreBtn.addEventListener("click", () => {
                closeMenu();
                fileInput.click();
            });
            fileInput.addEventListener("change", handleRestoreFileSelected);
        }

        if (modalCloseBtn) {
            modalCloseBtn.addEventListener("click", closeRestoreModal);
        }
        if (modalCancelBtn) {
            modalCancelBtn.addEventListener("click", closeRestoreModal);
        }
        if (modalConfirmBtn) {
            modalConfirmBtn.addEventListener("click", executePendingRestore);
        }
        if (modal) {
            modal.addEventListener("click", (e) => {
                if (e.target === modal) {
                    closeRestoreModal();
                }
            });
        }
    };

    window.PayTempBackup = Object.freeze({
        generateBackupFilename,
        buildBackupPayload,
        parseAndValidateBackup
    });

    document.addEventListener("DOMContentLoaded", initDropdownAndRestoreUI);
})();
