/**
 * @summary A browser can show this first URL after declining the original window.open.
 * Let the opener finish its own pending launch before the Neo workers start.
 */
let resumed = false;

try {
    resumed = window.opener?.Neo?.Main?.resumeWindowOpen(window)
} catch {
    // The opener may have navigated away while the browser was asking for permission.
}

if (!resumed) {
    document.querySelector('p').textContent = 'Close this window, return to Across the Desk and click the button again.'
}
