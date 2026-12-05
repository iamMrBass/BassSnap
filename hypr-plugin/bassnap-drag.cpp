// bassnap-drag: Hyprland plugin for BassSnap (github.com/iamMrBass/BassSnap).
// Tells the BassSnap shell plugin when ANY window move-drag starts and ends
// (titlebar drags on floating workspaces, Super+drag, ...) on socket2:
//   custom>>bassnap,drag-start,<address>
//   custom>>bassnap,drag-end
// and answers `hyprctl snapdeco` with each window's titlebar/border size.
#include <hyprland/src/plugins/PluginAPI.hpp>
#include <hyprland/src/Compositor.hpp>
#include <hyprland/src/desktop/view/window/Window.hpp>
#include <hyprland/src/event/EventBus.hpp>
#include <hyprland/src/layout/LayoutManager.hpp>
#include <hyprland/src/layout/supplementary/DragController.hpp>
#include <hyprland/src/layout/target/Target.hpp>
#include <hyprland/src/ipc/s2/S2.hpp>
#include <hyprland/src/ipc/s1/S1.hpp>
#include <hyprland/src/desktop/state/WindowState.hpp>
#include <hyprland/src/render/decorations/DecorationPositioner.hpp>
#include <format>

static CHyprSignalListener s_motion, s_ended;
static bool                s_active = false;
static SP<IPC::Socket1::SCommand> s_decoCmd;

// `hyprctl snapdeco` -> {"0xaddr":[left,top,right,bottom],...}: the space each
// window's decorations (titlebar, border) take outside its surface, so a snap
// can keep the titlebar on screen instead of pushing it above the top edge.
static IPC::Socket1::SResponse snapdeco(const IPC::Socket1::SRequest&) {
    std::string out = "{";
    bool        first = true;
    for (auto& w : Desktop::windowState()->windows()) {
        if (!w) continue;
        auto e = g_pDecorationPositioner->getWindowDecorationReserved(w);
        out += std::format("{}\"0x{:x}\":[{},{},{},{}]", first ? "" : ",", (uintptr_t)w.get(), (int)e.topLeft.x, (int)e.topLeft.y,
                           (int)e.bottomRight.x, (int)e.bottomRight.y);
        first = false;
    }
    return IPC::Socket1::SResponse(out + "}");
}

static void post(std::string data) {
    if (auto& s = IPC::Socket2::sock())
        s->postEvent({.event = "custom", .data = std::move(data)});
}

APICALL EXPORT std::string PLUGIN_API_VERSION() { return HYPRLAND_API_VERSION; }

APICALL EXPORT PLUGIN_DESCRIPTION_INFO PLUGIN_INIT(HANDLE handle) {
    if (std::string(__hyprland_api_get_hash()) != __hyprland_api_get_client_hash())
        throw std::runtime_error("bassnap-drag: built for a different Hyprland version; rebuild it");

    s_decoCmd = HyprlandAPI::registerHyprCtlCommand(handle, IPC::Socket1::SCommand{.name = "snapdeco", .handler = snapdeco});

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
        post(std::format("bassnap,drag-start,0x{:x}", (uintptr_t)w.get()));
    });
    s_ended = dc->m_events.ended.listen([] {
        if (!s_active) return;
        s_active = false;
        post("bassnap,drag-end");
    });
    return {"bassnap-drag", "BassSnap: snap events for every window drag", "iamMrBass", "2.0"};
}

APICALL EXPORT void PLUGIN_EXIT() {
    s_motion.reset();
    s_ended.reset();
}
