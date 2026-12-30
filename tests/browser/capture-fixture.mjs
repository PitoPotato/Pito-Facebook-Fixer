/** Minimal encrypted recall event source for DOM suites that verify persistent aliases. */
export function installFixtureRecallSource() {
  const previousRequire = window.require;
  const record = {exports: {handleEvents() {}}};
  const modulesMap = {MAWBridgeUIEventHandler: record};
  window.__d ||= function () {};
  window.require = name => {
    if (name === '__debug') return {modulesMap};
    return previousRequire?.(name);
  };
  window.fixtureRecall = (original, replacement) => {
    record.exports.handleEvents(null, [
      {tag: 'DeleteMessages', value: {threadJid: '20002@msgr', messages: [{msgId: original}]}},
      {tag: 'NewMsg', value: {chatJid: '20002@msgr', msgId: replacement, type_: 'Revoked'}}
    ]);
  };
}
