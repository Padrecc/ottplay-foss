/** Playback selection only. Transport, decoder probes and effects belong to the host. */
interface PlexPlaybackPlan {
    direct: boolean;
    media: any;
    mediaIndex: number;
    mime: string;
    path: string;
    videoCodec: string;
}

interface PlexPlaybackPolicyPorts {
    canPlayType(mime: string): string;
    path(value: any): string;
}

function plexPlaybackCore(): any {
    return typeof window === "undefined" ? null : (window as any).OttPlayCore;
}

/**
 * The qualified core owns codec/mime selection and the AUTO/ORIGINAL/COMPATIBLE
 * walk. Host ports still resolve Part keys and probe `canPlayType`.
 */
function planPlexPlayback(
    values: any,
    mode: "auto" | "original" | "compatible",
    ports: PlexPlaybackPolicyPorts
): PlexPlaybackPlan | null {
    var core = plexPlaybackCore();
    if (!core || typeof core.plexPlaybackPlan !== "function") return null;
    var plan: any = null;
    try {
        plan = core.plexPlaybackPlan(
            JSON.stringify(values === undefined ? null : values),
            mode,
            function (key: string): string {
                return ports.path(key);
            },
            function (mime: string): string {
                return ports.canPlayType(mime);
            }
        );
    } catch (_) {
        return null;
    }
    return plan || null;
}

(window as any).__ottPlexPlaybackPolicy = { plan: planPlexPlayback };
