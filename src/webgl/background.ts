import { AmbientSound } from './core/ambient';
import { Engine } from './core/engine';
import { LiquidState } from './states/LiquidState';
import { PlanetState } from './states/PlanetState';

class NebulaBackground {
    private engine: Engine | null = null;
    // The liquid lives on every page (pages only change its pose); /music shows the planet.
    private liquid = new LiquidState();
    private planet = new PlanetState();
    private page = 'home';
    private posed = false;
    private audioContext: AudioContext | null = null;
    private mediaAnalyser: AnalyserNode | null = null;
    private connectedMedia: HTMLMediaElement | null = null;
    private ambient = new AmbientSound('/music/background.mp3', () => this.getAudioContext(), 0.5);

    public setup(target: HTMLElement) {
        if (this.engine) return;

        this.engine = new Engine(target);
        this.engine.add(this.liquid);
        this.engine.add(this.planet);
        this.engine.activate(this.page === 'music' ? this.planet.id : this.liquid.id);
        this.syncAnalyser();
        this.engine.start();
    }

    public setScene(page: string) {
        const fromMusic = this.page === 'music';
        this.page = page;

        if (page === 'music') {
            this.engine?.activate(this.planet.id);
        } else {
            // Animate between poses only while the liquid is on screen; otherwise snap.
            this.liquid.setPose(page === 'home' ? 'home' : 'side', !this.posed || fromMusic);
            this.engine?.activate(this.liquid.id);
        }
        this.posed = true;
        this.syncAnalyser();
    }

    public connectAudio(mediaElement: HTMLAudioElement) {
        if (this.connectedMedia === mediaElement) return;

        try {
            const ctx = this.getAudioContext();
            const source = ctx.createMediaElementSource(mediaElement);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 1024;
            analyser.smoothingTimeConstant = 0.5; // keep kick transients for the bass pulse

            source.connect(analyser);
            analyser.connect(ctx.destination);

            this.connectedMedia = mediaElement;
            this.mediaAnalyser = analyser;
            this.syncAnalyser();
        } catch (e) {
            console.warn('Audio context could not be created:', e);
        }
    }

    /** Background music: muted until the user unmutes it (call from a click). */
    public setSoundMuted(muted: boolean) {
        const done = this.ambient.setMuted(muted);
        this.syncAnalyser();
        return done;
    }

    /** Duck the background music while a track plays. Call from a user gesture. */
    public duckSound(ducked: boolean) {
        this.audioContext?.resume();
        return this.ambient.setDucked(ducked);
    }

    public isSoundMuted() {
        return this.ambient.muted;
    }

    public isMounted() {
        return this.engine !== null;
    }

    public destroy() {
        this.engine?.dispose();
        this.engine = null;
    }

    private getAudioContext() {
        this.audioContext ??= new AudioContext();
        return this.audioContext;
    }

    /** Music page reacts to the playing track; everywhere else to the ambience. */
    private syncAnalyser() {
        const analyser = this.page === 'music' && this.mediaAnalyser ? this.mediaAnalyser : this.ambient.analyser;
        if (analyser) this.engine?.setAnalyser(analyser);
    }
}

export const galaxy = new NebulaBackground();
