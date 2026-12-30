$INCLUDE("_filter_visible.js");
$INCLUDE("_is_present.js");

function getTabLists() {
    const tabLists = filterVisible(document.querySelectorAll('[role="tablist"]'));

    return tabLists
        .map((tabList) => {
            const tabs = filterVisible(tabList.querySelectorAll('[role="tab"]')).filter((tab) => {
                // Bluesky's primary page tabs use this pattern, including the
                // currently unnamed selector on search, notifications, and lists.
                return /-selector-\d+$/.test(tab.getAttribute("data-testid") || "");
            });
            return { tabList, tabs };
        })
        .filter(({ tabs }) => tabs.length > 0);
}

function getNotificationTabs() {
    const tabLists = filterVisible(document.querySelectorAll('[role="tablist"]'));
    for (const tabList of tabLists) {
        const tabs = filterVisible(tabList.querySelectorAll('[role="tab"]'));
        if (tabs.some(isAriaSelected)) {
            return tabs;
        }
    }
    return [];
}

function isAriaSelected(tab) {
    return tab.getAttribute("aria-selected") === "true" ||
        /(?:^|[\s,])selected(?:$|[\s,])/i.test(tab.getAttribute("aria-label") || "");
}

function getSelectedTabIndex(tabs) {
    const ariaSelectedIndex = tabs.findIndex(isAriaSelected);
    if (ariaSelectedIndex >= 0) {
        return ariaSelectedIndex;
    }

    // The main Bluesky tab rows mark selection with a colored underline nested
    // inside the label. Its depth varies across page types, so search the tab.
    return tabs.findIndex((tab) =>
        Array.from(tab.querySelectorAll("[style]")).some((elem) =>
            isPresent(elem.style.backgroundColor)
        )
    );
}

function navigateTabElems(tabs, direction) {
    if (tabs.length === 0) {
        console.warn("Could not find tabs");
        return;
    }

    const selected = getSelectedTabIndex(tabs);
    if (selected < 0) {
        console.warn("Could not find selected tab");
        return;
    }

    const nextIndex = (selected + direction + tabs.length) % tabs.length;
    tabs[nextIndex].click();
}

function navigateTab(direction) {
    if (window.location.pathname.match(/\/notifications/)) {
        navigateTabElems(getNotificationTabs(), direction);
        return;
    }

    const tabLists = getTabLists();
    if (tabLists.length === 0) {
        console.warn("Could not find a visible page tab list");
        return;
    }

    // A page may keep other tab lists mounted for hidden content. Prefer the
    // visible list with the largest set of page tabs; this excludes filter chips.
    tabLists.sort((a, b) => b.tabs.length - a.tabs.length);
    navigateTabElems(tabLists[0].tabs, direction);
}

navigateTab($__DIRECTION__);
