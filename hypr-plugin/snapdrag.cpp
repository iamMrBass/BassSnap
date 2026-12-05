// bass-snap-drag: tell the Window Snap shell plugin when ANY window move-drag
// starts and ends (titlebar drags on floating workspaces, Super+drag, ...),
// by posting the same socket2 custom events its keybinds used to send:
//   custom>>window-snap,drag-start,<address>
//   custom>>window-snap,drag-end
#include <hyprland/src/plugins/PluginAPI.hpp>
#include <hyprland/src/Compositor.hpp>
#include <hyprland/src/desktop/view/window/Window.hpp>
#include <hyprland/src/event/EventBus.hpp>
#include <hyprland/src/layout/LayoutManager.hpp>
#include <hyprland/src/layout/supplementary/DragController.hpp>
#include <hyprland/src/layout/target/Target.hpp>
#include <hyprland/src/ipc/s2/S2.hpp>
#include <format>

static CHyprSignalListener s_motion, s_ended;
static bool                s_active = false;

static void post(std::string data) {
    if (auto& s = IPC::Socket2::sock())
        s->postEvent({.event = "custom", .data = std::move(data)});
}

APICALL EXPORT std::string PLUGIN_API_VERSION() { return HYPRLAND_API_VERSION; }

APICALL EXPORT PLUGIN_DESCRIPTION_INFO PLUGIN_INIT(HANDLE) {
    if (std::string(__hyprland_api_get_hash()) != __hyprland_api_get_client_hash())
        throw std::runtime_error("bass-snap-drag: incompatible Hyprland");

    auto& dc = g_layoutManager->dragController();
    // motion fires on every pointer move during a drag; the first one after
    // the drag threshold is our "start". Resizes (MBIND_RESIZE) are ignored.
    s_motion = dc->m_events.motion.listen([] {
        if (s_active) return;
        auto& d = g_layoutManager->dragController();
        if (d->mode() != MBIND_MOVE || !d->dragThresholdReached()) return;
        auto t = d->target();
        auto w = t ? t->window() : nullptr;
        if (!w) return;
        s_active = true;
        post(std::format("window-snap,drag-start,0x{:x}", (uintptr_t)w.get()));
    });
    s_ended = dc->m_events.ended.listen([] {
        if (!s_active) return;
        s_active = false;
        post("window-snap,drag-end");
    });
    return {"bass-snap-drag", "Window Snap events for every window drag", "Bass", "1.0"};
}

APICALL EXPORT void PLUGIN_EXIT() {
    s_motion.reset();
    s_ended.reset();
}
