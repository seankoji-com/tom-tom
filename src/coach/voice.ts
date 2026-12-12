export function bindVoice(button: HTMLButtonElement) {
  const synth = window.speechSynthesis;
  const key = "tom-tom-spoken-coach";
  let requested = false;
  let voice: SpeechSynthesisVoice | undefined;
  try { requested = localStorage.getItem(key) === "true"; } catch { /* Optional storage. */ }
  function refresh() {
    const voices = synth?.getVoices() ?? [];
    voice = voices.find(v => /^en[-_]AU$/i.test(v.lang)) ?? voices.find(v => /^en([-_]|$)/i.test(v.lang));
    button.disabled = !voice;
    button.title = voice ? "Spoken coach (V)" : "No English voice available";
    button.setAttribute("aria-pressed", String(requested && !!voice));
    button.textContent = requested && voice ? "Voice on" : "Voice off";
  }
  function toggle() {
    if (!voice) return;
    requested = !requested;
    if (!requested) synth.cancel();
    try { localStorage.setItem(key, String(requested)); } catch { /* Keep the session setting. */ }
    refresh();
  }
  refresh();
  synth?.addEventListener("voiceschanged", refresh);
  button.addEventListener("click", toggle);
  window.addEventListener("keydown", e => {
    if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && e.key.toLowerCase() === "v") toggle();
  });
  return {
    clear() { if (requested) synth?.cancel(); },
    say(line: string) {
      if (!requested || !voice || document.hidden || synth.speaking) return;
      const utterance = new SpeechSynthesisUtterance(line);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      synth.speak(utterance);
    },
  };
}
