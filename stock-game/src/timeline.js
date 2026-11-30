// Pure timeline rules. All times are server milliseconds; this module contains no timers.
export function stageDuration(s, phase = s.phase, round = s.round_index) {
  const r = s.scenario.rounds[round];
  return (phase === 'briefing' ? r.briefingSeconds : r.durationSeconds) * 1000;
}

export function nextStage(s, at, skipDiscussion = false) {
  if (s.phase === 'briefing') {
    return { phase: 'open', round_index: s.round_index, deadline: at + stageDuration(s, 'open'), remaining: null, resume_phase: null };
  }
  if (!skipDiscussion && s.scenario.rounds[s.round_index].pauseAfter) {
    return { phase: 'paused', round_index: s.round_index, deadline: null, remaining: 0, resume_phase: 'advance' };
  }
  if (s.round_index === s.scenario.rounds.length - 1) {
    return { phase: 'ended', round_index: s.round_index, deadline: null, remaining: null, resume_phase: null };
  }
  const round = s.round_index + 1;
  const phase = s.scenario.rounds[round].briefingSeconds ? 'briefing' : 'open';
  return { phase, round_index: round, deadline: at + stageDuration(s, phase, round), remaining: null, resume_phase: null };
}

export function controlTransition(s, action, now) {
  const automatic = s.scenario.mode === 'auto';
  const base = { phase: s.phase, round_index: s.round_index, deadline: s.deadline, remaining: s.remaining, resume_phase: s.resume_phase };
  if (action === 'start' && s.phase === 'waiting') {
    return { ...base, phase: 'open', deadline: automatic ? now + stageDuration(s, 'open') : null, remaining: null, resume_phase: null };
  }
  if (action === 'pause' && ['open', 'briefing'].includes(s.phase)) {
    return { ...base, phase: 'paused', deadline: null, remaining: automatic ? Math.max(0, s.deadline - now) : null, resume_phase: s.phase };
  }
  if (action === 'resume' && s.phase === 'paused') {
    if (automatic && s.resume_phase === 'advance') return nextStage({ ...s, phase: 'open' }, now, true);
    const phase = s.resume_phase === 'briefing' ? 'briefing' : 'open';
    return { ...base, phase, deadline: automatic ? now + (s.remaining ?? stageDuration(s, phase)) : null, remaining: null, resume_phase: null };
  }
  if (action === 'next' && s.phase === 'paused' && s.round_index < s.scenario.rounds.length - 1) {
    return { ...base, round_index: s.round_index + 1, remaining: automatic ? stageDuration(s, 'open', s.round_index + 1) : null, resume_phase: 'open' };
  }
  if (action === 'advance' && automatic && ['open', 'briefing'].includes(s.phase)) return nextStage(s, now, true);
  if (action === 'extend' && automatic && ['open', 'briefing', 'paused'].includes(s.phase) && s.resume_phase !== 'advance') {
    if ((s.deadline ? s.deadline - now : s.remaining) + 60000 > 7200000) throw Error('当前阶段已足够长，请先完成这一阶段。');
    return { ...base, deadline: s.deadline == null ? null : s.deadline + 60000, remaining: s.phase === 'paused' ? s.remaining + 60000 : s.remaining };
  }
  if (action === 'end' && ['open', 'briefing', 'paused'].includes(s.phase)) {
    return { ...base, phase: 'ended', deadline: null, remaining: null, resume_phase: null };
  }
  throw Error('活动状态已经变化，请查看当前阶段后再操作。');
}

export function publicTiming(s, now = Date.now()) {
  return { automatic: s.scenario.mode === 'auto', serverNow: now, deadline: s.deadline,
    remainingMs: s.phase === 'paused' ? s.remaining : s.deadline == null ? null : Math.max(0, s.deadline - now),
    discussion: s.phase === 'paused' && s.resume_phase === 'advance' };
}
