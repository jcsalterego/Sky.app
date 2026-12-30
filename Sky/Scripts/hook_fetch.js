$INCLUDE("_filters.js");

async function overrideGet(...args) {
    const request = args[0];
    const url = typeof request === "string" ? request : request?.url || request?.href;
    // Network failures propagate to the caller. Never repeat a request because
    // parsing, filtering, or the native bridge failed.
    const response = await window._fetch(...args);
    if (typeof url !== "string") return response;

    let endpoint;
    try {
        endpoint = new URL(url, window.location.href).pathname;
    } catch (_) {
        return response;
    }

    const notifications = endpoint === "/xrpc/app.bsky.notification.listNotifications";
    const conversations = endpoint === "/xrpc/chat.bsky.convo.listConvos";
    const unreadCounts = endpoint === "/xrpc/chat.bsky.convo.getUnreadCounts";
    const orderPosts = url.indexOf("https://search.bsky.social/search/posts") === 0
        && localStorage.getItem("featureOrderPosts") === "yes";
    const hideReplies = endpoint === "/xrpc/app.bsky.feed.getTimeline"
        && localStorage.getItem("featureHideHomeReplies") === "yes";

    // Most responses need no inspection. In particular, leave feeds, profiles,
    // and search results untouched when their optional filters are disabled.
    if (!notifications && !conversations && !unreadCounts && !orderPosts && !hideReplies) return response;
    if (!/application\/json/i.test(response.headers.get("Content-Type") || "")) return response;

    try {
        // Keep the original readable if JSON parsing or filtering fails. Only
        // the few endpoints above now incur response buffering and JSON parsing.
        let data = await response.clone().json();
        let badgeData;
        if (unreadCounts && Number.isInteger(data?.unreadAcceptedConvos)
            && Number.isInteger(data?.unreadRequestConvos)
            && data.unreadAcceptedConvos >= 0 && data.unreadRequestConvos >= 0) {
            badgeData = {
                unreadAcceptedConvos: data.unreadAcceptedConvos,
                unreadRequestConvos: data.unreadRequestConvos,
            };
        } else if (notifications && Array.isArray(data?.notifications)) {
            badgeData = {
                ...(typeof data.seenAt === "string" ? {seenAt: data.seenAt} : {}),
                notifications: data.notifications.map(notification => {
                    const rootUri = notification.record?.reply?.root?.uri;
                    return {
                        uri: notification.uri,
                        isRead: notification.isRead,
                        ...(typeof notification.indexedAt === "string" ? {indexedAt: notification.indexedAt} : {}),
                        ...(rootUri === undefined ? {} : {
                            record: {reply: {root: {uri: rootUri}}},
                        }),
                    };
                }),
            };
        } else if (conversations && Array.isArray(data?.convos)) {
            badgeData = {convos: data.convos.map(convo => ({
                id: convo.id,
                unreadCount: convo.unreadCount,
            }))};
        }
        if (badgeData) {
            // Swift only needs badge fields, not post bodies, embeds, or members.
            window.webkit.messageHandlers.fetch.postMessage({url, response: badgeData});
        }

        if (orderPosts) {
            data.sort((post2, post1) =>
                post1.post.createdAt < post2.post.createdAt ? -1 : 1
            );
        }
        if (hideReplies) data = removeHomeReplies(data);
        if (orderPosts || hideReplies) {
            return new Response(JSON.stringify(data), {
                status: response.status,
                statusText: response.statusText,
                headers: {"Content-Type": "application/json"},
            });
        }
    } catch (_) {
        // Avoid retaining response/request objects in Inspector's console and
        // preserve the original response if optional integration fails.
    }
    return response;
}

// updateSeen returns an empty body. Bridge its request timestamp only after
// the server accepts it, without inspecting or buffering the response body.
async function overrideUpdateSeen(url, ...args) {
    let payload = Promise.resolve(null);
    try {
        const body = args[1]?.body;
        if (typeof body === "string") {
            payload = Promise.resolve(JSON.parse(body));
        } else if (body === undefined && typeof args[0]?.clone === "function") {
            // Clone before fetch consumes a Request's body. Only this small,
            // explicitly selected endpoint gets its request body inspected.
            payload = args[0].clone().json().catch(() => null);
        }
    } catch (_) { /* An invalid optional payload must not block the request. */ }
    const response = await window._fetch(...args);
    if (response.ok) {
        const data = await payload;
        if (typeof data?.seenAt === "string" && Number.isFinite(Date.parse(data.seenAt))) {
            try {
                window.webkit.messageHandlers.fetch.postMessage({url, response: {seenAt: data.seenAt}});
            } catch (_) { /* Preserve the successful response if the bridge fails. */ }
        }
    }
    return response;
}

function hookFetch() {
    if (window._fetch !== undefined) return;
    window._fetch = window.fetch.bind(window);
    window.fetch = function (...args) {
        const method = (args[1]?.method || args[0]?.method || "GET").toUpperCase();
        if (method === "GET") return overrideGet(...args);
        if (method === "POST") {
            const request = args[0];
            const url = typeof request === "string" ? request : request?.url || request?.href;
            try {
                if (new URL(url, window.location.href).pathname === "/xrpc/app.bsky.notification.updateSeen") {
                    return overrideUpdateSeen(url, ...args);
                }
            } catch (_) { /* Let fetch handle invalid URLs. */ }
        }
        return window._fetch(...args);
    };
}

hookFetch();
