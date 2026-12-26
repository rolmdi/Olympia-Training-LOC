"use strict";

const gameSound = (() => {
  const control = document.querySelector("#sound-toggle");
  const Audio = window.AudioContext ?? window.webkitAudioContext;
  const preference = "olympia-sound";
  const recordings = {
    warmup: { track: "MainTime", correct: "CorrectAnswer", wrong: "WrongAnswer", timeout: "FinishTurn" },
    finish: { track: "StartTurn", answer: "20Seconds", correct: "CorrectFinish", wrong: "WrongFinish" },
    tangtoc: {
      startRound: "TangTocStartRound",
      questionShowing: "TangTocQuestionShowing",
      answer20: "TangToc20Seconds",
      answer30: "TangToc30Seconds",
      answerShowing: "TangTocAnswerShowing",
      correct: "TangTocCorrect",
      wrong: "TangTocWrong",
      finishRound: "TangTocFinishRound"
    },
    vcnv: {
      startRound: "VcnvStartRound",
      rowsShow: "VcnvRowsShow",
      rowChoose: "VcnvRowChoose",
      rowQuestionShow: "VcnvRowQuestionShow",
      answer15: "Vcnv15Seconds",
      answerShowing: "VcnvAnswerShowing",
      correctRow: "VcnvCorrectRow",
      wrongRow: "VcnvWrongRow",
      pictureReveal: "VcnvPictureReveal",
      obstacleGrant: "VcnvObstacleGrant",
      correctObstacle: "VcnvCorrectObstacle"
    }
  };
  // Each note is [offset, frequency, duration, gain, waveform].
  const cues = {
    reveal: [[0, 440, .09, .33, "triangle"], [.08, 622, .20, .31]],
    enabled: [[0, 548, .09, .31], [.08, 730, .14, .28]]
  };
  const buffers = new Map();
  const playing = new Set();
  const track = { request: null, source: null, onInterrupted: null };
  const effect = { request: null, source: null, onInterrupted: null };
  const trackEndWaiters = new Set();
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
    const interrupted = channel.onInterrupted;
    channel.request = null;
    channel.onInterrupted = null;
    if (channel.source) {
      const src = channel.source;
      channel.source = null;
      try { src.stop(); } catch {}
    }
    if (interrupted) interrupted();
  }

  function flushTrackWaiters(info) {
    const waiters = [...trackEndWaiters];
    trackEndWaiters.clear();
    for (const waiter of waiters) waiter(info);
  }

  function stopTrack() {
    timing = null;
    stopRecording(track);
    trackEndWaiters.clear();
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

        const { level, offset = 0, duration, loop = false, onStarted, onEnded } = options;
        const gain = audio.createGain();
        gain.gain.value = level;
        gain.connect(audio.destination);
        const source = audio.createBufferSource();
        source.buffer = buffer;
        source.loop = loop;
        source.connect(gain);
        source.onended = () => {
          const isCurrent = channel.request === request;
          if (channel.source === source) channel.source = null;
          if (isCurrent) {
            channel.request = null;
            channel.onInterrupted = null;
          }
          source.disconnect();
          gain.disconnect();
          if (isCurrent && onEnded) onEnded({ played: true });
        };
        const now = audio.currentTime;
        source.start(now, offset);
        channel.source = source;
        if (onStarted) onStarted(buffer.duration * 1000);
        if (duration !== undefined) source.stop(now + duration);
      }).catch(() => {
        if (channel.request === request) {
          channel.request = null;
          channel.onInterrupted = null;
          playbackOptions?.onFailed?.();
        }
      });
    } catch {
      // Playback must not interrupt the game.
    }
  }

  function playTrack() {
    const current = timing;
    playRecording(track, current.name, buffer => {
      const now = performance.now();
      if (now >= current.deadline && !current.allowTail) return null;
      if (current.onDuration) {
        const duration = buffer.duration * 1000;
        current.started = now;
        current.deadline = now + duration;
        current.onDuration(duration, current.deadline);
        current.onDuration = null;
      }
      const elapsed = Math.max(0, (now - current.started) / 1000);
      const shouldLoop = current.loop === "auto"
        ? (current.durationSec ?? 0) > buffer.duration + 0.1
        : Boolean(current.loop);
      if (!shouldLoop && elapsed >= buffer.duration) return null;
      const letTrackFinish = Boolean(current.allowTail && !shouldLoop &&
        Math.abs(buffer.duration - (current.durationSec ?? 0)) <= 4.5);
      return {
        loop: shouldLoop,
        level: current.level ?? (shouldLoop ? .40 : .76),
        offset: shouldLoop ? elapsed % buffer.duration : elapsed,
        duration: letTrackFinish
          ? undefined
          : (Number.isFinite(current.deadline) ? Math.max(0.01, (current.deadline - now) / 1000) : undefined),
        onEnded: () => flushTrackWaiters({ waited: true })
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

  function playCueByName(name, { onStarted, onEnded, onInterrupted, level = .76, watchdogMs = 6000 } = {}) {
    let finished = false;
    let watchdogId = 0;
    const clearWatchdog = () => {
      if (watchdogId) {
        clearTimeout(watchdogId);
        watchdogId = 0;
      }
    };
    const finishOnce = (fn, arg) => {
      clearWatchdog();
      if (finished) return;
      finished = true;
      fn?.(arg);
    };
    const cancel = () => {
      clearWatchdog();
      finished = true;
      if (effect.onInterrupted === interruptedHandler) stopRecording(effect);
    };
    const interruptedHandler = () => finishOnce(onInterrupted);

    stopNotes();
    stopRecording(effect);
    if (!name || !audible()) {
      queueMicrotask(() => finishOnce(onEnded, { played: false }));
      return { cancel };
    }
    const request = {};
    effect.request = request;
    effect.onInterrupted = interruptedHandler;
    if (watchdogMs > 0) {
      watchdogId = setTimeout(() => {
        if (finished || effect.request !== request) return;
        effect.request = null;
        effect.onInterrupted = null;
        finishOnce(onEnded, { played: false, timedOut: true });
      }, watchdogMs);
    }
    try {
      const audio = audioContext();
      const ready = audio.state === "running" ? Promise.resolve() : audio.resume();
      Promise.all([loadRecording(name, audio), ready]).then(([buffer]) => {
        if (finished || effect.request !== request) return;
        if (!audible() || audio.state !== "running") {
          effect.request = null;
          effect.onInterrupted = null;
          finishOnce(onEnded, { played: false });
          return;
        }
        clearWatchdog();
        const gain = audio.createGain();
        gain.gain.value = level;
        gain.connect(audio.destination);
        const source = audio.createBufferSource();
        source.buffer = buffer;
        source.connect(gain);
        source.onended = () => {
          const isCurrent = effect.request === request;
          if (effect.source === source) effect.source = null;
          if (isCurrent) {
            effect.request = null;
            effect.onInterrupted = null;
          }
          source.disconnect();
          gain.disconnect();
          if (isCurrent) finishOnce(onEnded, { played: true });
        };
        effect.source = source;
        source.start(audio.currentTime, 0);
        onStarted?.(buffer.duration * 1000);
      }).catch(() => {
        if (effect.request === request) {
          effect.request = null;
          effect.onInterrupted = null;
          finishOnce(onEnded, { played: false });
        }
      });
    } catch {
      effect.request = null;
      effect.onInterrupted = null;
      queueMicrotask(() => finishOnce(onEnded, { played: false }));
    }
    return { cancel };
  }

  function playTangTocCue(cue, options) {
    return playCueByName(recordings.tangtoc[cue], options);
  }

  function playVcnvCue(cue, options) {
    return playCueByName(recordings.vcnv[cue], options);
  }

  function startVcnv15s(deadlineMs, elapsedSec = 0) {
    stopNotes();
    stopRecording(effect);
    timing = {
      name: recordings.vcnv.answer15,
      started: performance.now() - Math.max(0, elapsedSec) * 1000,
      deadline: deadlineMs,
      loop: false,
      allowTail: true,
      durationSec: 15,
      level: .74
    };
    playTrack();
  }

  function startTangTocTimer(totalSec, deadlineMs, elapsedSec = 0) {
    stopNotes();
    stopRecording(effect);
    const name = totalSec <= 22 ? recordings.tangtoc.answer20 : recordings.tangtoc.answer30;
    timing = {
      name,
      started: performance.now() - Math.max(0, elapsedSec) * 1000,
      deadline: deadlineMs,
      loop: "auto",
      allowTail: true,
      durationSec: totalSec,
      level: .72
    };
    playTrack();
  }

  function waitForTrackEnd(callback, { maxWaitMs = 4500 } = {}) {
    let done = false;
    let timer = 0;
    const finish = info => {
      if (done) return;
      done = true;
      if (timer) {
        clearTimeout(timer);
        timer = 0;
      }
      trackEndWaiters.delete(finish);
      callback?.(info);
    };
    const cancel = () => {
      if (done) return;
      done = true;
      if (timer) {
        clearTimeout(timer);
        timer = 0;
      }
      trackEndWaiters.delete(finish);
    };
    if (!audible() || (!track.source && !track.request)) {
      queueMicrotask(() => finish({ waited: false }));
      return { cancel };
    }
    trackEndWaiters.add(finish);
    if (maxWaitMs > 0) {
      timer = setTimeout(() => finish({ waited: true, timedOut: true }), maxWaitMs);
    }
    return { cancel };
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
      else if (!globalThis.vcnvUI?.isAudioPlaying?.()) play("enabled");
      document.dispatchEvent(new CustomEvent("olympia:sound", { detail: { enabled } }));
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) silence();
      else if (timing) playTrack();
    });
  }

  return {
    play,
    prepare,
    startWarmup,
    startFinishIntro,
    startFinishAnswer,
    playResult,
    playTangTocCue,
    playVcnvCue,
    startTangTocTimer,
    startVcnv15s,
    waitForTrackEnd,
    isEnabled: () => enabled,
    stopTrack,
    stop
  };
})();
