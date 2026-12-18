/**
 * VS Code webviews cannot register service workers; a registration attempt
 * throws "InvalidStateError". Replace register() with a no-op before any
 * library runs.
 */
if ('serviceWorker' in navigator) {
	const container = navigator.serviceWorker;
	container.register = (): Promise<ServiceWorkerRegistration> =>
		new Promise<ServiceWorkerRegistration>(() => {
			// Never settles, like a registration that is still pending.
		});
}

export { };
