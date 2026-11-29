document.getElementById("ask").addEventListener("click", async () => {
  const out = document.getElementById("out");
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    out.textContent = "Microphone allowed. You can close this tab and use Hold to speak.";
  } catch (e) {
    out.textContent = `Failed: ${e.message}`;
  }
});
