const topics = [
  ['dashboard', 'Where should I start?', 'For a first visit, open Safety Lab and run all seven checks. To work on your own invoice export, open Repair. Dashboard counts only runs you chose to save in this browser.'],
  ['repair', 'How do I repair a CSV?', 'Choose a comma-separated invoice CSV with five columns, up to 1,000 data rows and 256 KiB. Preview it, review the five headers, and give consent before requesting AI mapping. Approval of unfamiliar names never skips value checks.'],
  ['repair', 'Why did my repair stop?', 'Read the error code below the preview. AMBIGUOUS_AMOUNT means a value such as "1,250" has no safe interpretation: confirm the intended amount with the source, then supply a corrected export. For DUPLICATE_ID, reconcile the records instead of dropping a row. GATEWAY_ACCOUNT_SETUP means the site owner must resolve Vercel access; changing invoice values will not help.'],
  ['history', 'Where is my saved run?', 'Saving is off by default. Select “Save this run on this device” before processing. Run History is specific to the browser profile and site. Reopening checks the input and verified output; opening the input for another attempt requires fresh consent.'],
  ['lab', 'What does Safety Lab prove?', 'Run a check to exercise the actual browser validator against a handcrafted fixture. A passing unsafe case means the validator stopped it for the expected reason. These checks use no AI and are not official Trap Pack results.'],
  ['evidence', 'How do I check a receipt?', 'Open Evidence and choose “Verify recorded audit now” to recompute the historical local run chain. Matching hashes show consistency with the recorded head, not independent signatures. For your own saved CSV, use Run History instead.'],
];

export function installHelp(node) {
  const page = document.body.dataset.page;
  const trigger = node('button', 'Ask for help', 'button help-launch');
  trigger.setAttribute('aria-haspopup', 'dialog');
  const dialog = node('dialog', undefined, 'help-panel');
  dialog.setAttribute('aria-labelledby', 'help-title');
  const header = node('div', undefined, 'help-heading');
  const title = node('h2', 'Workspace help');
  title.id = 'help-title';
  const close = node('button', 'Close', 'button');
  close.onclick = () => dialog.close();
  header.append(title, close);
  const guide = node('section');
  guide.append(node('h3', 'Help guide · written answers'));
  for (const [section, question, answer] of topics) {
    const item = node('details');
    item.open = section === page && !guide.querySelector('details[open]');
    item.append(node('summary', question), node('p', answer));
    guide.append(item);
  }
  const status = node('p');
  status.setAttribute('role', 'status');
  const label = node('label', 'Ask the on-device AI');
  label.htmlFor = 'help-question';
  const question = node('textarea');
  question.id = label.htmlFor;
  question.rows = 2;
  question.maxLength = 500;
  question.placeholder = 'What does AMBIGUOUS_AMOUNT mean?';
  const send = node('button', 'Ask privately', 'button primary');
  const answer = node('p', undefined, 'help-answer');
  answer.setAttribute('aria-live', 'polite');
  dialog.append(header, guide, label, node('p', 'Only your question and public workspace guidance go to the browser model. It cannot inspect files, approve repairs, or run tools. Closing clears this conversation.'), status, question, send, answer);
  document.body.append(trigger, dialog);

  const api = globalThis.LanguageModel;
  const options = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
  let availability, controller, session;
  function update() {
    question.disabled = !availability || Boolean(controller);
    send.disabled = question.disabled || !question.value.trim();
    send.textContent = availability === 'downloadable' ? 'Download browser model & ask' : 'Ask privately';
  }
  question.oninput = update;
  let generation = 0;
  trigger.onclick = async () => {
    const version = ++generation;
    availability = null;
    update();
    dialog.showModal();
    status.textContent = 'Checking this browser for private AI…';
    try {
      const state = api?.availability && api.create ? await api.availability(options) : 'unavailable';
      if (version !== generation) return;
      if (['available', 'downloadable', 'downloading'].includes(state)) {
        availability = state;
        status.textContent = state === 'available' ? 'On-device AI is ready. No cloud chat.' :
          'The browser needs model files. Asking will start or continue a potentially large download. The written guide needs no model.';
      } else status.textContent = 'On-device AI is unavailable here. Use the written guide above; no cloud fallback is used.';
    } catch { if (version === generation) status.textContent = 'Could not check the browser model. The written guide is available.'; }
    update();
  };
  send.onclick = async () => {
    const text = question.value.trim();
    if (!availability || controller || !text || text.length > 500) return;
    const current = new AbortController();
    controller = current;
    update();
    answer.textContent = '';
    status.textContent = 'Preparing the on-device model… Close to cancel.';
    try {
      if (!session) {
        const created = await api.create({
          ...options, signal: current.signal,
          initialPrompts: [{ role: 'system', content: `You are a read-only English help assistant for Last Good. Give short practical answers from the guide below. If unsure, say so. You cannot see files, history, account state or screen contents, or perform actions. Never request invoice rows or credentials. The current page is ${page}.\n${topics.map(([, q, a]) => `${q} ${a}`).join('\n')}` }],
        });
        if (current.signal.aborted) { created.destroy(); return; }
        session = created;
      }
      availability = 'available';
      status.textContent = 'Answering on this device… Close to cancel.';
      const result = await session.prompt(text, { signal: current.signal });
      if (!current.signal.aborted) {
        if (!result.trim()) throw new Error('Empty model response');
        answer.textContent = result;
        status.textContent = 'On-device AI answer · check important details against the guide.';
        question.value = '';
      }
    } catch {
      if (!current.signal.aborted) {
        session?.destroy();
        session = null;
        status.textContent = 'The on-device model could not answer. No question was sent to a server. Use the written guide or try again.';
      }
    } finally { if (controller === current) { controller = null; update(); } }
  };
  dialog.onclose = () => {
    generation++;
    controller?.abort();
    controller = null;
    session?.destroy();
    session = null;
    question.value = answer.textContent = '';
  };
  window.addEventListener('pagehide', () => { if (dialog.open) dialog.close(); });
}
