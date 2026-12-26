const { word } = await (await fetch('/words.json')).json();
globalThis.yggApp.onmessage = (e) => { document.getElementById('said').textContent = `${word}: ${e.data}`; };
globalThis.yggApp.postMessage(JSON.stringify({ n: 1, say: 'hello' }));
