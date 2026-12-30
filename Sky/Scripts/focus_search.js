function focusSearch() {
    // Bluesky's search input is now exposed as a combobox and has a stable
    // test id. Keep the accessible attributes as a fallback in case that id
    // changes again.
    let elem = document.querySelector(
        'input[data-testid="searchScreenInput"], input[role="combobox"][aria-label="Search"]'
    );
    if (elem) {
        elem.focus();
        return true;
    }
    return false;
}
focusSearch();
