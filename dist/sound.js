"use strict";

const gameSound = (() => {
  const control = document.querySelector("#sound-toggle");
  const Audio = window.AudioContext ?? window.webkitAudioContext;
  const preference = "olympia-sound";
  const recordings = {
    warmup: { track: "MainTime", correct: "CorrectAnswer", wrong: "WrongAnswer", timeout: "FinishTurn" },
    finish: { track: "StartTurn", answer: "20Seconds", correct: "CorrectFinish", wrong: "WrongFinish" }
  };
  // Each note is [offset, frequency, duration, gain, waveform].
  const cues = {
    reveal: [[0, 440, .09, .33, "triangle"], [.08, 622, .20, .31]],
    enabled: [[0, 548, .09, .31], [.08, 730, .14, .28]]
  };
  const buffers = new Map();
  const playing = new Set();
  const track = { request: null, source: null };
  const effect = { request: null, source: null };
  let enabled = true;
  let context;
  let output;
  let playback = 0;
  let timing = null;

  function audioContext() {
    if (!context) {
      context = new Audio();
      output = context.createGain();
      output.gain.value = .22;
      output.connect(context.destination);
    }
    return context;
  }

  function audible() {
    return enabled && Audio && !document.hidden;
  }

  function loadRecording(name, audio) {
    if (!buffers.has(name)) {
      const buffer = fetch(`./audio/${name}.mp3`).then(response => {
        if (!response.ok) throw new Error("Audio file unavailable");
        return response.arrayBuffer();
      }).then(bytes => audio.decodeAudioData(bytes)).catch(error => {
        buffers.delete(name);
        throw error;
      });
      buffers.set(name, buffer);
    }
    return buffers.get(name);
  }

  function prepare(mode) {
    if (!audible()) return;
    try {
      const audio = audioContext();
      for (const name of Object.values(recordings[mode])) loadRecording(name, audio).catch(() => {});
    } catch {
      // The round can begin when audio is unavailable.
    }
  }

  function stopNotes() {
    playback++;
    for (const oscillator of playing) oscillator.stop();
    playing.clear();
  }

  function stopRecording(channel) {
    channel.request = null;
    channel.source?.stop();
    channel.source = null;
  }

  function stopTrack() {
    timing = null;
    stopRecording(track);
  }

  function silence() {
    stopNotes();
    stopRecording(track);
    stopRecording(effect);
    if (timing) timing.onDuration = null;
  }

  function stop() {
    timing = null;
    silence();
  }

  function playRecording(channel, name, playbackOptions) {
    stopRecording(channel);
    if (!audible()) return;
    const request = {};
    channel.request = request;
    try {
      const audio = audioContext();
      const ready = audio.state === "running" ? Promise.resolve() : audio.resume();
      Promise.all([loadRecording(name, audio), ready]).then(([buffer]) => {
        if (channel.request !== request || !audible() || audio.state !== "running") return;
        const options = playbackOptions(buffer);
        if (!options) return;

        const { level, offset = 0, duration, loop = false } = options;
        const gain = audio.createGain();
        gain.gain.value = level;
        gain.connect(audio.destination);
        const source = audio.createBufferSource();
        source.buffer = buffer;
        source.loop = loop;
        source.connect(gain);
        source.onended = () => {
          if (channel.source === source) channel.source = null;
          source.disconnect();
          gain.disconnect();
        };
        const now = audio.currentTime;
        source.start(now, offset);
        channel.source = source;
        if (duration !== undefined) source.stop(now + duration);
      }).catch(() => {});
    } catch {
      // Playback must not interrupt the game.
    }
  }

  function playTrack() {
    const current = timing;
    playRecording(track, current.name, buffer => {
      const now = performance.now();
      if (now >= current.deadline) return null;
      if (current.onDuration) {
        const duration = buffer.duration * 1000;
        current.started = now;
        current.deadline = now + duration;
        current.onDuration(duration, current.deadline);
        current.onDuration = null;
      }
      const elapsed = (now - current.started) / 1000;
      if (!current.loop && elapsed >= buffer.duration) return null;
      return {
        loop: current.loop,
        level: current.loop ? .40 : .76,
        offset: current.loop ? elapsed % buffer.duration : elapsed,
        duration: Number.isFinite(current.deadline) ? (current.deadline - now) / 1000 : undefined
      };
    });
  }

  function startWarmup(deadline = Infinity, duration) {
    stop();
    const started = duration === undefined ? performance.now() : deadline - duration;
    timing = { name: recordings.warmup.track, started, deadline, loop: true };
    playTrack();
  }

  function startFinishIntro(deadline, duration, onDuration) {
    stop();
    timing = {
      name: recordings.finish.track, started: deadline - duration, deadline, loop: false,
      onDuration: audible() ? onDuration : null
    };
    playTrack();
  }

  function startFinishAnswer(deadline, duration, revealDelay) {
    stopNotes();
    stopRecording(effect);
    timing = { name: recordings.finish.answer, started: deadline - duration, deadline: deadline + revealDelay, loop: false };
    playTrack();
  }

  function playResult(mode, cue) {
    const name = recordings[mode][cue];
    if (!name) return;
    stopNotes();
    playRecording(effect, name, () => ({ level: .76 }));
  }

  function schedule(notes) {
    const now = context.currentTime;
    for (const [offset, frequency, duration, level, waveform = "sine"] of notes) {
      const start = now + offset;
      const envelope = context.createGain();
      envelope.gain.setValueAtTime(.0001, start);
      envelope.gain.exponentialRampToValueAtTime(level, start + .008);
      envelope.gain.exponentialRampToValueAtTime(.0001, start + duration);
      envelope.connect(output);

      const oscillator = context.createOscillator();
      oscillator.frequency.value = frequency;
      oscillator.type = waveform;
      oscillator.connect(envelope);
      oscillator.onended = () => {
        playing.delete(oscillator);
        oscillator.disconnect();
        envelope.disconnect();
      };
      oscillator.start(start);
      playing.add(oscillator);
      oscillator.stop(start + duration + .005);
    }
  }

  function play(cue) {
    if (!audible() || effect.source || track.source) return;
    stopNotes();
    const request = playback;
    try {
      const audio = audioContext();
      if (audio.state === "running") {
        schedule(cues[cue]);
      } else {
        audio.resume().then(() => {
          if (playback === request && audible() && !effect.source && !track.source && audio.state === "running") {
            schedule(cues[cue]);
          }
        }).catch(() => {});
      }
    } catch {
      // Audio availability is independent of the game clock.
    }
  }

  function showPreference() {
    control.setAttribute("aria-pressed", String(enabled));
    control.title = enabled ? "Tắt âm thanh" : "Bật âm thanh";
  }

  if (Audio) {
    try { enabled = localStorage.getItem(preference) !== "off"; } catch { /* use the session default */ }
    control.hidden = false;
    showPreference();
    control.addEventListener("click", () => {
      enabled = !enabled;
      showPreference();
      try { localStorage.setItem(preference, enabled ? "on" : "off"); } catch { /* keep the session preference */ }
      if (!enabled) silence();
      else if (timing) playTrack();
      else play("enabled");
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) silence();
      else if (timing) playTrack();
    });
  }

  return { play, prepare, startWarmup, startFinishIntro, startFinishAnswer, playResult, stopTrack, stop };
})();
