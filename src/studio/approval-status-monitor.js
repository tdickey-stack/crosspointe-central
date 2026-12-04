// Keep one live request per project, and never apply results after unmount/sign-out.
export function createStudioApprovalStatusMonitor({client, projectId, onChange}) {
  let disposed = false;
  let pending;
  let refreshAgain = false;
  let packages = [];
  let stopWatching;
  let watchedId = "";

  function refresh() {
    if (disposed) return Promise.resolve();
    if (pending) { refreshAgain = true; return pending; }
    pending = Promise.resolve().then(() => client.listStudio(projectId)).then(response => {
      if (disposed) return;
      packages = response.packages.filter(pkg => pkg.canManage);
      if (packages.some(pkg => !Array.isArray(pkg.studioItems))) throw Error("Approval status is not available yet.");
      onChange({packages, loading: false, error: ""});
    }).catch(error => {
      if (!disposed) {
        packages = [];
        onChange({packages: [], loading: false, error: error.status === 403 ? "Approval status is no longer available to your account." : "Could not refresh approval status. Try again when you’re connected."});
      }
    }).finally(() => {
      pending = null;
      if (refreshAgain && !disposed) { refreshAgain = false; refresh(); }
    });
    return pending;
  }

  return {
    refresh,
    watch(packageId) {
      if (disposed || watchedId === packageId) return;
      stopWatching?.();
      watchedId = packageId;
      stopWatching = packageId && client.watch ? client.watch(packageId, revision => {
        if (!disposed && watchedId === packageId && packages.find(pkg => pkg.id === packageId)?.revision !== revision) refresh();
      }, () => { if (!disposed && watchedId === packageId) refresh(); }) : null;
    },
    dispose() { disposed = true; stopWatching?.(); },
  };
}
