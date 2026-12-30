/** Stubs of the wires that join a card to its neighbours. Decoration only. */
export function Wires({ from = true, to = true }: { from?: boolean; to?: boolean }) {
  return (
    <span aria-hidden>
      {from && (
        <>
          <svg className="wire wire-in" viewBox="0 0 12 96">
            <path d="M0 60C5 66 6 72 12 72" />
          </svg>
          <span className="socket socket-in" />
        </>
      )}
      {to && (
        <>
          <svg className="wire wire-out" viewBox="0 0 12 96">
            <path d="M0 48C6 48 7 54 12 60" />
          </svg>
          <span className="socket socket-out" />
        </>
      )}
    </span>
  );
}
