document.getElementById("ask").addEventListener("click", async () => {
  const out = document.getElementById("out");
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    out.textContent = "Microphone allowed. Returning you to the TalkFill panel…";
    // The panel notices the grant by itself; this tab is no longer needed.
    setTimeout(() => window.close(), 1200);
  } catch (e) {
    out.textContent =
      e && e.name === "NotAllowedError"
        ? "Blocked. Open chrome://settings/content/microphone, allow TalkFill, then try again."
        : `Failed: ${e.message}`;
  }
});
