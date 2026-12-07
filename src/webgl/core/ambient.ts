/**
 * Looping background track, streamed (not decoded into memory) through Web Audio
 * so it can be faded and analysed. Muted until the first user gesture (see
 * NebulaBackground.armAutoplay) or an explicit unmute.
 */
export class AmbientSound {
    readonly element: HTMLAudioElement;
    analyser: AnalyserNode | null = null;
    muted = true;
    private ducked = false;

    private gain: GainNode | null = null;
    private context: AudioContext | null = null;
    private routed = false;
    private hidden = false;
    private pauseTimer = 0;

    constructor(
        src: string,
        private getContext: () => AudioContext,
        private volume = 0.5
    ) {
        this.element = new Audio(src);
        this.element.loop = true;
        this.element.preload = 'none';
        // Belt and braces: restart if a browser ever fires 'ended' on a looping element.
        this.element.addEventListener('ended', () => {
            this.element.currentTime = 0;
            this.element.play().catch(() => {});
        });

        document.addEventListener('visibilitychange', () => {
            this.hidden = document.hidden;
            this.sync(0.4);
        });
    }

    /** Must be called from a user gesture (click) the first time. */
    setMuted(muted: boolean) {
        this.muted = muted;
        if (!muted) this.route();
        return this.sync(muted ? 0.6 : 2.5);
    }

    /** Silence while a music track plays, without changing the user's mute choice. */
    setDucked(ducked: boolean) {
        this.ducked = ducked;
        return this.sync(ducked ? 0.5 : 1.5);
    }

    private route() {
        if (this.routed) return;
        this.routed = true;

        try {
            const ctx = (this.context = this.getContext());
            const source = ctx.createMediaElementSource(this.element);
            this.gain = ctx.createGain();
            this.gain.gain.value = 0;
            this.analyser = ctx.createAnalyser();
            this.analyser.fftSize = 1024;
            this.analyser.smoothingTimeConstant = 0.5;

            source.connect(this.gain);
            this.gain.connect(this.analyser);
            this.analyser.connect(ctx.destination);
            ctx.resume();
        } catch (e) {
            console.warn('Ambient sound could not be routed through Web Audio:', e);
        }
    }

    private sync(duration: number): Promise<void> {
        if (!this.routed) return Promise.resolve();
        const audible = !this.muted && !this.hidden && !this.ducked;
        const target = audible ? this.volume : 0;

        clearTimeout(this.pauseTimer);
        if (audible) this.element.play().catch(() => {});

        if (this.gain && this.context) {
            const now = this.context.currentTime;
            const param = this.gain.gain;
            param.cancelScheduledValues(now);
            param.setValueAtTime(param.value, now);
            param.linearRampToValueAtTime(target, now + duration);
        } else {
            this.element.volume = target;
        }

        return new Promise(resolve => {
            this.pauseTimer = window.setTimeout(() => {
                if (!audible) this.element.pause();
                resolve();
            }, duration * 1000);
        });
    }
}
