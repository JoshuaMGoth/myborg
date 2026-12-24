/** Shown above the app in the public demo. */
export function DemoBanner() {
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-accent-600 px-4 py-2 text-center text-sm text-white">
      <span><b>Demo.</b> These computers and files are made up, so click anything.</span>
      <a className="font-semibold underline" href="https://github.com/JoshuaMGoth/myborg#-quick-start">Install My Borg free</a>
    </div>
  );
}
