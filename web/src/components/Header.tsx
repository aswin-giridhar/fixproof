"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useAccount } from "wagmi";
import { networks } from "@/lib/env";
import { useNetwork } from "@/lib/network";

export function Header() {
  const { isConnected, chainId } = useAccount();
  const { net, select, switchingTo, switchError } = useNetwork();
  const wrongNetwork = isConnected && chainId !== net.chain.id && !switchingTo;

  return (
    <>
      <header className="topbar">
        <div className="shell topbar-in">
          <a href="/" className="brand" aria-label="Fixproof home">
            <svg className="brand-mark" viewBox="0 0 28 28" aria-hidden="true">
              <rect x="1.5" y="1.5" width="25" height="25" rx="5" fill="none" stroke="currentColor" strokeWidth="2.2" />
              <path d="M8 14.5l4 4 8-9" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="brand-name">Fixproof</span>
          </a>
          <p className="tagline">Pay AI agents only for fixes a check can prove</p>
          <div className="topbar-end">
            {networks.length > 1 ? (
              <div className="net-switch" role="radiogroup" aria-label="Network">
                {networks.map((n) => (
                  <button key={n.key} type="button" role="radio" aria-checked={n.key === net.key} disabled={Boolean(switchingTo)} onClick={() => select(n.key)}>
                    {n.label}
                  </button>
                ))}
              </div>
            ) : (
              <span className="net-badge">
                <span className="net-dot" aria-hidden="true" />
                {net.chain.name} <span className="muted">· {net.chain.id}</span>
              </span>
            )}
            <ConnectButton chainStatus="icon" showBalance={false} accountStatus="address" />
          </div>
        </div>
      </header>
      {switchingTo && (
        <div className="banner info" role="status">
          <div className="shell">
            Confirm the switch to <strong>{switchingTo.chain.name}</strong> in your wallet. If no window opened, click the wallet icon in your browser toolbar.
          </div>
        </div>
      )}
      {switchError && !switchingTo && (
        <div className="banner" role="alert">
          <div className="shell">{switchError}</div>
        </div>
      )}
      {wrongNetwork && (
        <div className="banner" role="alert">
          <div className="shell banner-in">
            <span>
              Your wallet is on another network. Fixproof runs on <strong>{net.chain.name} ({net.chain.id})</strong>.
            </span>
            <button type="button" className="btn small" onClick={() => select(net.key)}>
              Switch network
            </button>
          </div>
        </div>
      )}
    </>
  );
}
