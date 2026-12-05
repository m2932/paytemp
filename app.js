(() => {
    "use strict";

    const PAY_ITEM_ID_REGEX = /^\d{1,16}$/;
    const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

    let payList = Object.create(null);
    let appearPayed = false;

    const isValidPayItemId = (key) => {
        return typeof key === "string" && !FORBIDDEN_KEYS.has(key) && PAY_ITEM_ID_REGEX.test(key);
    };

    const isPlainObject = (val) => {
        return val !== null && typeof val === "object" && !Array.isArray(val);
    };

    const parseSafeInt = (val) => {
        if (typeof val === "number") {
            return Number.isFinite(val) ? Math.trunc(val) : 0;
        }
        if (typeof val === "string" && val.trim() !== "") {
            const parsed = Number.parseInt(val, 10);
            return Number.isFinite(parsed) ? parsed : 0;
        }
        return 0;
    };

    const deriveDateFromId = (id) => {
        const ts = Number(id);
        if (!Number.isFinite(ts)) {
            return "";
        }
        const d = new Date(ts);
        if (Number.isNaN(d.getTime())) {
            return "";
        }
        return d.toISOString().slice(0, 10);
    };

    const normalizePayItem = (raw, id) => {
        const dateStr = raw.date == null
            ? deriveDateFromId(id)
            : (typeof raw.date === "string" ? raw.date : "");
        const itemStr = typeof raw.item === "string" ? raw.item : "";
        const valueNum = parseSafeInt(raw.value);
        const isPayedStr = raw.isPayed === "checked" ? "checked" : "";

        return {
            date: dateStr,
            item: itemStr,
            value: valueNum,
            isPayed: isPayedStr
        };
    };

    const isStoredPayItemObject = (obj) => {
        if (!isPlainObject(obj)) {
            return false;
        }
        return (
            Object.prototype.hasOwnProperty.call(obj, "item") ||
            Object.prototype.hasOwnProperty.call(obj, "value")
        );
    };

    const savePayItem = (id, item) => {
        if (!isValidPayItemId(String(id))) {
            return;
        }
        const normalized = normalizePayItem(item, String(id));
        localStorage.setItem(String(id), JSON.stringify(normalized));
    };

    const loadAllPayItem = () => {
        const nextList = Object.create(null);
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (!isValidPayItemId(key)) {
                continue;
            }
            const rawStr = localStorage.getItem(key);
            if (rawStr === null) {
                continue;
            }
            try {
                const parsed = JSON.parse(rawStr);
                if (!isStoredPayItemObject(parsed)) {
                    continue;
                }
                nextList[key] = normalizePayItem(parsed, key);
            } catch (_err) {
                // Ignore non-JSON or corrupted entries unrelated to PayTemp
            }
        }
        payList = nextList;
    };

    const getAllPayItems = () => {
        loadAllPayItem();
        const copy = Object.create(null);
        for (const id of Object.keys(payList)) {
            const entry = payList[id];
            copy[id] = {
                date: entry.date,
                item: entry.item,
                value: entry.value,
                isPayed: entry.isPayed
            };
        }
        return copy;
    };

    const getSortedPayListIDs = () => {
        return Object.keys(payList).sort((idA, idB) => {
            const dateA = payList[idA].date;
            const dateB = payList[idB].date;
            const timeA = dateA ? Date.parse(dateA) : Number.NaN;
            const timeB = dateB ? Date.parse(dateB) : Number.NaN;
            const validA = !Number.isNaN(timeA);
            const validB = !Number.isNaN(timeB);

            if (validA && validB && timeA !== timeB) {
                return timeA - timeB;
            }
            if (validA !== validB) {
                return validA ? -1 : 1;
            }
            return Number(idA) - Number(idB);
        });
    };

    const sumPaytempValue = () => {
        let total = 0;
        for (const id of Object.keys(payList)) {
            if (payList[id].isPayed === "") {
                total += parseSafeInt(payList[id].value);
            }
        }
        const totalEl = document.getElementById("total_value");
        if (totalEl) {
            totalEl.textContent = String(total);
        }
    };

    const switchIsPayed = (id, checkboxEl, rowEl) => {
        if (!payList[id]) {
            return;
        }
        if (checkboxEl.checked) {
            payList[id].isPayed = "checked";
            rowEl.classList.add("ispayed-checked");
        } else {
            payList[id].isPayed = "";
            rowEl.classList.remove("ispayed-checked");
        }
        savePayItem(id, payList[id]);
        sumPaytempValue();
    };

    const editItemField = (id, target, newValue) => {
        if (!payList[id]) {
            return;
        }
        if (target === "value") {
            payList[id].value = parseSafeInt(newValue);
        } else if (target === "date" || target === "item") {
            payList[id][target] = String(newValue);
        } else {
            return;
        }
        savePayItem(id, payList[id]);
        if (target === "value") {
            sumPaytempValue();
        }
    };

    const deleteItem = (id) => {
        delete payList[id];
        localStorage.removeItem(id);
    };

    const generateUniqueId = () => {
        let candidate = Date.now();
        while (localStorage.getItem(String(candidate)) !== null) {
            candidate += 1;
        }
        return String(candidate);
    };

    const addNewItem = () => {
        const dateEl = document.getElementById("new_date");
        const itemEl = document.getElementById("new_item");
        const valueEl = document.getElementById("new_value");

        const id = generateUniqueId();
        const date = dateEl ? dateEl.value : "";
        const item = itemEl ? itemEl.value : "";
        const value = valueEl ? parseSafeInt(valueEl.value) : 0;

        savePayItem(id, { date, item, value, isPayed: "" });
        init();
    };

    const createItemListElement = (id, entry) => {
        const li = document.createElement("li");
        li.className = "list-group-item";

        const row = document.createElement("div");
        row.className = "form-row align-items-center";
        if (entry.isPayed === "checked") {
            row.classList.add("ispayed-checked");
        }
        row.id = `${id}_line`;

        const checkCol = document.createElement("div");
        checkCol.className = "col-1 form-check";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "form-control form-control-sm form-check-input position-static";
        checkbox.id = `${id}_isPayed`;
        checkbox.checked = entry.isPayed === "checked";
        checkbox.setAttribute("aria-label", "精算完了");
        checkbox.addEventListener("change", () => switchIsPayed(id, checkbox, row));
        checkCol.appendChild(checkbox);

        const dateInput = document.createElement("input");
        dateInput.type = "date";
        dateInput.className = "form-control form-control-sm col-4 font-small";
        dateInput.id = `${id}_date`;
        dateInput.value = entry.date;
        dateInput.setAttribute("aria-label", "立替日");
        dateInput.addEventListener("change", () => editItemField(id, "date", dateInput.value));

        const itemInput = document.createElement("input");
        itemInput.type = "text";
        itemInput.className = "form-control form-control-sm col-4 font-small";
        itemInput.id = `${id}_item`;
        itemInput.value = entry.item;
        itemInput.setAttribute("aria-label", "品目");
        itemInput.addEventListener("input", () => editItemField(id, "item", itemInput.value));

        const valueInput = document.createElement("input");
        valueInput.type = "number";
        valueInput.className = "form-control form-control-sm col-2 font-small";
        valueInput.id = `${id}_value`;
        valueInput.value = String(entry.value);
        valueInput.setAttribute("aria-label", "金額");
        valueInput.addEventListener("input", () => editItemField(id, "value", valueInput.value));

        const deleteCol = document.createElement("div");
        deleteCol.className = "col-1";
        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "btn btn-secondary rounded-circle p-0 btn-circle-sm";
        deleteBtn.textContent = "-";
        deleteBtn.setAttribute("aria-label", "項目を削除");
        deleteBtn.addEventListener("click", () => {
            deleteItem(id);
            init();
        });
        deleteCol.appendChild(deleteBtn);

        row.appendChild(checkCol);
        row.appendChild(dateInput);
        row.appendChild(itemInput);
        row.appendChild(valueInput);
        row.appendChild(deleteCol);
        li.appendChild(row);
        return li;
    };

    const createNewItemElement = () => {
        const li = document.createElement("li");
        li.className = "list-group-item";

        const row = document.createElement("div");
        row.className = "form-row align-items-center";

        const dateInput = document.createElement("input");
        dateInput.type = "date";
        dateInput.className = "form-control form-control-sm col-4 font-small";
        dateInput.id = "new_date";
        dateInput.placeholder = "date";
        dateInput.setAttribute("aria-label", "新規立替日");

        const itemInput = document.createElement("input");
        itemInput.type = "text";
        itemInput.className = "form-control form-control-sm col-4 font-small";
        itemInput.id = "new_item";
        itemInput.placeholder = "item";
        itemInput.setAttribute("aria-label", "新規品目");

        const valueInput = document.createElement("input");
        valueInput.type = "number";
        valueInput.className = "form-control form-control-sm col-3 font-small";
        valueInput.id = "new_value";
        valueInput.placeholder = "price";
        valueInput.setAttribute("aria-label", "新規金額");

        const addCol = document.createElement("div");
        addCol.className = "col-1";
        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "btn btn-primary rounded-circle p-0 form-control form-control-sm btn-circle-sm";
        addBtn.textContent = "+";
        addBtn.setAttribute("aria-label", "項目を追加");
        addBtn.addEventListener("click", addNewItem);
        addCol.appendChild(addBtn);

        row.appendChild(dateInput);
        row.appendChild(itemInput);
        row.appendChild(valueInput);
        row.appendChild(addCol);
        li.appendChild(row);
        return li;
    };

    const viewPayList = () => {
        loadAllPayItem();
        const listEl = document.getElementById("payList");
        if (!listEl) {
            return;
        }
        const fragment = document.createDocumentFragment();

        for (const id of getSortedPayListIDs()) {
            const entry = payList[id];
            if (!appearPayed && entry.isPayed === "checked") {
                continue;
            }
            fragment.appendChild(createItemListElement(id, entry));
        }

        fragment.appendChild(createNewItemElement());
        listEl.textContent = "";
        listEl.appendChild(fragment);
    };

    const checkAllIsPayed = () => {
        for (const id of Object.keys(payList)) {
            if (payList[id].isPayed === "") {
                payList[id].isPayed = "checked";
                savePayItem(id, payList[id]);
            }
        }
        init();
    };

    const deleteAllPayed = () => {
        for (const id of Object.keys(payList)) {
            if (payList[id].isPayed === "checked") {
                deleteItem(id);
            }
        }
        init();
    };

    const switchAppearPayed = () => {
        appearPayed = !appearPayed;
        const showAllBtn = document.getElementById("btn-show-all");
        if (showAllBtn) {
            showAllBtn.classList.toggle("active", appearPayed);
            showAllBtn.setAttribute("aria-pressed", String(appearPayed));
        }
        init();
    };

    const restorePayItems = (validatedItems, mode) => {
        if (mode !== "overwrite" && mode !== "merge") {
            throw new Error("不正な復元モードです。");
        }
        const snapshot = getAllPayItems();
        const snapshotKeys = Object.keys(snapshot);
        const incomingKeys = Object.keys(validatedItems);

        try {
            if (mode === "overwrite") {
                for (const key of snapshotKeys) {
                    localStorage.removeItem(key);
                }
            }
            for (const key of incomingKeys) {
                const entry = validatedItems[key];
                localStorage.setItem(key, JSON.stringify({
                    date: entry.date,
                    item: entry.item,
                    value: entry.value,
                    isPayed: entry.isPayed
                }));
            }
        } catch (err) {
            // Roll back to previous snapshot on storage failure (e.g. QuotaExceededError)
            for (const key of incomingKeys) {
                localStorage.removeItem(key);
            }
            for (const key of snapshotKeys) {
                localStorage.setItem(key, JSON.stringify(snapshot[key]));
            }
            init();
            throw err;
        }

        init();
        return {
            importedCount: incomingKeys.length,
            totalCount: Object.keys(payList).length
        };
    };

    const init = () => {
        viewPayList();
        sumPaytempValue();
    };

    const registerServiceWorker = () => {
        if ("serviceWorker" in navigator) {
            navigator.serviceWorker
                .register("./service-worker.js")
                .then((registration) => {
                    registration.onupdatefound = () => {
                        registration.update();
                    };
                })
                .catch(() => {
                    // Service Worker registration failed (e.g. file:// protocol)
                });
        }
    };

    const bindStaticControls = () => {
        const doneAllBtn = document.getElementById("btn-done-all");
        const showAllBtn = document.getElementById("btn-show-all");
        const deleteAllBtn = document.getElementById("btn-delete-all");

        if (doneAllBtn) {
            doneAllBtn.addEventListener("click", checkAllIsPayed);
        }
        if (showAllBtn) {
            showAllBtn.setAttribute("aria-pressed", String(appearPayed));
            showAllBtn.addEventListener("click", switchAppearPayed);
        }
        if (deleteAllBtn) {
            deleteAllBtn.addEventListener("click", deleteAllPayed);
        }
    };

    window.PayTempApp = Object.freeze({
        init,
        getAllPayItems,
        restorePayItems,
        isValidPayItemId,
        normalizePayItem
    });

    document.addEventListener("DOMContentLoaded", () => {
        bindStaticControls();
        init();
    });

    window.addEventListener("load", registerServiceWorker);
})();
