import ts from 'typescript';

const verbs = new Set(['post', 'put', 'patch', 'delete', 'deleteBody', 'upload']);
const draftMethods = new Set([
  'reviseDraft',
  'invite',
  'changeProfiles',
  'addNote',
  'renameFolder',
  'setLists',
  'add',
  'importCsv',
  'changePassword',
]);
const visit = (node, fn) => {
  fn(node);
  ts.forEachChild(node, child => visit(child, fn));
};
const key = node => `${node.getSourceFile().fileName}:${node.name?.getText()}`;
const clientMutation = declaration =>
  /\/api\/api-client\.ts$/.test(declaration.getSourceFile().fileName) &&
  verbs.has(declaration.name?.getText());

/** Follow typed API implementations, including abstract contracts and private request adapters. */
export function adminMutationCalls(program) {
  const checker = program.getTypeChecker();
  const api = program
    .getSourceFiles()
    .filter(
      file =>
        /\/api\//.test(file.fileName) && !/\/(?:fake|testing)\/|\.spec\.ts$/.test(file.fileName),
    );
  const methods = [];
  for (const file of api)
    visit(file, node => {
      if (ts.isMethodDeclaration(node) && node.body) methods.push(node);
    });
  const mutations = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const method of methods) {
      if (mutations.has(key(method))) continue;
      visit(method.body, node => {
        if (!ts.isCallExpression(node)) return;
        const declaration = checker.getResolvedSignature(node)?.declaration;
        if (!declaration) return;
        if (clientMutation(declaration) || mutations.has(key(declaration))) {
          mutations.add(key(method));
          changed = true;
        }
      });
    }
  }
  const calls = [];
  for (const file of program
    .getSourceFiles()
    .filter(
      file =>
        /\/features\/admin-/.test(file.fileName) &&
        !/\.spec\.ts$|-testing\.ts$/.test(file.fileName),
    )) {
    visit(file, node => {
      if (!ts.isCallExpression(node)) return;
      const declaration = checker.getResolvedSignature(node)?.declaration;
      if (declaration && (clientMutation(declaration) || mutations.has(key(declaration))))
        calls.push(node);
    });
  }
  return calls;
}

/** A request must be the helper's input; a helper elsewhere in the file or in a nested catch proves nothing. */
export function unhandledAdminMutations(program) {
  const checker = program.getTypeChecker();
  const needsRecovery = call => {
    const name = checker.getResolvedSignature(call)?.declaration?.name?.getText() ?? '';
    if (!/^(?:save|update|create|delete|edit)/.test(name) && !draftMethods.has(name)) return false;
    for (let parent = call.parent; parent; parent = parent.parent) {
      // Serial language reconciliation has no draft: its existing boolean outcome keeps the chosen language.
      if (
        ts.isMethodDeclaration(parent) &&
        parent.name.getText() === 'saveLanguage' &&
        parent.parent.name?.getText() === 'AdminSession'
      )
        return false;
      // A bulk delete reports each row once; replaying the complete selection would duplicate confirmed writes.
      if (ts.isCallExpression(parent)) {
        const declaration = checker.getResolvedSignature(parent)?.declaration;
        if (
          declaration?.name?.getText() === 'execute' &&
          declaration.parent.name?.getText() === 'AdminListSelection'
        )
          return false;
      }
    }
    return true;
  };
  return adminMutationCalls(program).filter(call => {
    let child = call;
    for (let parent = call.parent; parent; child = parent, parent = parent.parent) {
      if (ts.isFunctionLike(parent)) break;
      if (!ts.isCallExpression(parent)) continue;
      const declaration = checker.getResolvedSignature(parent)?.declaration;
      if (
        declaration?.name?.getText() !== 'adminMutation' ||
        !/\/admin-save-recovery\/admin-save-failure\.ts$/.test(declaration.getSourceFile().fileName)
      )
        continue;
      if (parent.arguments[0] !== child || parent.arguments.length !== 2) continue;
      const policy = checker.getTypeAtLocation(parent.arguments[1]);
      const policies = policy.isUnion() ? policy.types : [policy];
      if (
        needsRecovery(call) &&
        policies.some(type => type.flags & ts.TypeFlags.StringLiteral && type.value === 'outcome')
      )
        return true;
      return false;
    }
    return true;
  });
}
