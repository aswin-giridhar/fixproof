// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title Fixproof
/// @notice Bounties paid in a stablecoin only when a deterministic check proves the fix.
///         Agents claim with a bond drawn from a capped, expiring, revocable mandate; a registered
///         verifier signs an EIP-712 verdict; the contract pays or slashes on that verdict alone.
contract Fixproof is EIP712, ReentrancyGuard, Pausable, Ownable {
    using SafeERC20 for IERC20;

    uint256 public constant CLAIM_WINDOW = 15 minutes;
    uint256 public constant MAX_FEE_BPS = 300;
    bytes32 public constant VERDICT_TYPEHASH = keccak256(
        "Verdict(uint256 bountyId,bytes32 checkId,bytes32 targetHash,bytes32 artifactHash,uint32 beforeCount,uint32 afterCount,uint32 newViolations,uint64 issuedAt)"
    );

    bytes32 public constant MANDATE_TYPEHASH = keccak256(
        "MandateConsent(address operator,address sessionKey,uint256 budget,uint256 maxBondPerClaim,uint64 expiry)"
    );

    enum Status {
        None,
        Open,
        Claimed,
        Paid,
        Reclaimed
    }

    struct Bounty {
        address owner;
        bytes32 checkId;
        bytes32 targetHash;
        uint32 baseline;
        uint32 targetMax;
        uint256 reward;
        uint256 bond;
        uint64 deadline;
        Status status;
        address claimant; // session key holding the current claim
        uint64 claimedAt;
    }

    /// @notice What an agent operator lets one session key do. The key can only claim and settle;
    ///         bonds come from `budget`, payouts always go to `operator`.
    struct Mandate {
        address operator;
        uint256 budget; // unlocked bond budget still available
        uint256 maxBondPerClaim;
        uint64 expiry;
        bool active;
    }

    struct Verdict {
        uint256 bountyId;
        bytes32 checkId;
        bytes32 targetHash;
        bytes32 artifactHash;
        uint32 beforeCount;
        uint32 afterCount;
        uint32 newViolations;
        uint64 issuedAt;
    }

    IERC20 public immutable token;
    address public treasury;
    uint256 public feeBps;
    uint256 public bountyCount;

    mapping(uint256 => Bounty) public bounties;
    mapping(address => Mandate) public mandates;
    mapping(bytes32 => mapping(address => bool)) public verifiers;
    mapping(bytes32 => bool) public usedVerdict;

    event BountyCreated(
        uint256 indexed bountyId,
        address indexed owner,
        bytes32 indexed checkId,
        bytes32 targetHash,
        uint32 baseline,
        uint32 targetMax,
        uint256 reward,
        uint256 bond,
        uint64 deadline
    );
    event MandateOpened(
        address indexed sessionKey, address indexed operator, uint256 budget, uint256 maxBondPerClaim, uint64 expiry
    );
    event MandateRevoked(address indexed sessionKey, address indexed operator, uint256 refunded);
    event Claimed(uint256 indexed bountyId, address indexed sessionKey, uint256 bond);
    event Settled(
        uint256 indexed bountyId,
        bool passed,
        bytes32 artifactHash,
        uint32 beforeCount,
        uint32 afterCount,
        uint32 newViolations,
        address verifier,
        uint256 paidToOperator
    );
    event ClaimExpired(uint256 indexed bountyId, address indexed sessionKey, uint256 bondToOwner);
    event Reclaimed(uint256 indexed bountyId, uint256 amount);
    event VerifierSet(bytes32 indexed checkId, address indexed verifier, bool allowed);
    event FeeSet(uint256 feeBps, address treasury);

    error InvalidParams();
    error NotBountyOwner();
    error NotOperator();
    error WrongStatus();
    error DeadlinePassed();
    error DeadlineNotReached();
    error MandateInactive();
    error MandateExists();
    error BondTooHigh();
    error BudgetExhausted();
    error NotClaimant();
    error ClaimWindowOpen();
    error ClaimWindowClosed();
    error WrongBounty();
    error WrongCheck();
    error WrongTarget();
    error BadVerifier();
    error VerdictUsed();
    error FeeTooHigh();
    error BadSessionSig();

    constructor(IERC20 token_, address treasury_, uint256 feeBps_)
        EIP712("Fixproof", "1")
        Ownable(msg.sender)
    {
        if (address(token_) == address(0) || treasury_ == address(0)) revert InvalidParams();
        if (feeBps_ > MAX_FEE_BPS) revert FeeTooHigh();
        token = token_;
        treasury = treasury_;
        feeBps = feeBps_;
    }

    // ---------------------------------------------------------------- owner side

    function createBounty(
        bytes32 checkId,
        bytes32 targetHash,
        uint32 baseline,
        uint32 targetMax,
        uint256 reward,
        uint256 bond,
        uint64 deadline
    ) external whenNotPaused nonReentrant returns (uint256 id) {
        if (reward == 0 || bond == 0 || targetMax >= baseline || deadline <= block.timestamp || targetHash == bytes32(0)) {
            revert InvalidParams();
        }
        id = ++bountyCount;
        bounties[id] = Bounty({
            owner: msg.sender,
            checkId: checkId,
            targetHash: targetHash,
            baseline: baseline,
            targetMax: targetMax,
            reward: reward,
            bond: bond,
            deadline: deadline,
            status: Status.Open,
            claimant: address(0),
            claimedAt: 0
        });
        token.safeTransferFrom(msg.sender, address(this), reward);
        emit BountyCreated(id, msg.sender, checkId, targetHash, baseline, targetMax, reward, bond, deadline);
    }

    /// @notice Owner takes the reward back once the deadline has passed and nobody was paid.
    ///         A claim still pending past its window is expired first (its bond goes to the owner).
    function reclaim(uint256 id) external nonReentrant {
        Bounty storage b = bounties[id];
        if (msg.sender != b.owner) revert NotBountyOwner();
        if (block.timestamp < b.deadline) revert DeadlineNotReached();
        if (b.status == Status.Claimed) {
            if (block.timestamp <= b.claimedAt + CLAIM_WINDOW) revert ClaimWindowOpen();
            _expire(id, b);
        }
        if (b.status != Status.Open) revert WrongStatus();
        b.status = Status.Reclaimed;
        token.safeTransfer(b.owner, b.reward);
        emit Reclaimed(id, b.reward);
    }

    // ---------------------------------------------------------------- agent operator side

    /// @param sessionSig EIP-712 MandateConsent signed by the session key: proof the key agreed to
    ///        serve this operator under these limits, so nobody can squat someone else's key.
    function openMandate(
        address sessionKey,
        uint256 budget,
        uint256 maxBondPerClaim,
        uint64 expiry,
        bytes calldata sessionSig
    )
        external
        whenNotPaused
        nonReentrant
    {
        if (sessionKey == address(0) || expiry <= block.timestamp || maxBondPerClaim > budget) revert InvalidParams();
        bytes32 consent = mandateDigest(msg.sender, sessionKey, budget, maxBondPerClaim, expiry);
        if (ECDSA.recover(consent, sessionSig) != sessionKey) revert BadSessionSig();
        Mandate storage m = mandates[sessionKey];
        // A session key is bound to the first operator that registers it: nobody else can take it over.
        if (m.operator != address(0) && m.operator != msg.sender) revert NotOperator();
        if (m.active && block.timestamp < m.expiry) revert MandateExists();
        // Renewing an expired mandate refunds whatever budget it still held.
        uint256 refund = m.active ? m.budget : 0;
        mandates[sessionKey] = Mandate({
            operator: msg.sender,
            budget: budget,
            maxBondPerClaim: maxBondPerClaim,
            expiry: expiry,
            active: true
        });
        token.safeTransferFrom(msg.sender, address(this), budget);
        if (refund > 0) token.safeTransfer(msg.sender, refund);
        emit MandateOpened(sessionKey, msg.sender, budget, maxBondPerClaim, expiry);
    }

    /// @notice Instantly disables a session key and refunds its unlocked budget to the operator.
    function revokeMandate(address sessionKey) external nonReentrant {
        Mandate storage m = mandates[sessionKey];
        if (msg.sender != m.operator) revert NotOperator();
        if (!m.active) revert MandateInactive();
        uint256 refund = m.budget;
        m.active = false;
        m.budget = 0;
        if (refund > 0) token.safeTransfer(m.operator, refund);
        emit MandateRevoked(sessionKey, m.operator, refund);
    }

    // ---------------------------------------------------------------- agent (session key) side

    function claim(uint256 id) external whenNotPaused nonReentrant {
        Bounty storage b = bounties[id];
        if (b.status != Status.Open) revert WrongStatus();
        if (block.timestamp >= b.deadline) revert DeadlinePassed();
        Mandate storage m = mandates[msg.sender];
        if (!m.active || block.timestamp >= m.expiry) revert MandateInactive();
        if (b.bond > m.maxBondPerClaim) revert BondTooHigh();
        if (b.bond > m.budget) revert BudgetExhausted();
        m.budget -= b.bond;
        b.status = Status.Claimed;
        b.claimant = msg.sender;
        b.claimedAt = uint64(block.timestamp);
        emit Claimed(id, msg.sender, b.bond);
    }

    /// @notice Pays or slashes on a verdict signed by a verifier registered for the bounty's check.
    ///         Anyone may submit it; the signature is the authority. Not pausable, so a pause can never
    ///         turn an honest pending claim into a slash.
    function settle(uint256 id, Verdict calldata v, bytes calldata signature) external nonReentrant {
        Bounty storage b = bounties[id];
        if (b.status != Status.Claimed) revert WrongStatus();
        if (block.timestamp > b.claimedAt + CLAIM_WINDOW) revert ClaimWindowClosed();
        if (v.bountyId != id) revert WrongBounty();
        if (v.checkId != b.checkId) revert WrongCheck();
        if (v.targetHash != b.targetHash) revert WrongTarget();

        bytes32 digest = verdictDigest(v);
        if (usedVerdict[digest]) revert VerdictUsed();
        address signer = ECDSA.recover(digest, signature);
        if (!verifiers[b.checkId][signer]) revert BadVerifier();
        usedVerdict[digest] = true;

        bool passed = v.newViolations == 0 && v.afterCount < v.beforeCount && v.afterCount <= b.targetMax;
        Mandate storage m = mandates[b.claimant];
        uint256 paid;

        if (passed) {
            b.status = Status.Paid;
            uint256 fee = (b.reward * feeBps) / 10_000;
            paid = b.reward - fee;
            _returnBond(m, b.bond);
            if (fee > 0) token.safeTransfer(treasury, fee);
            token.safeTransfer(m.operator, paid);
        } else {
            b.status = Status.Open;
            b.claimant = address(0);
            b.claimedAt = 0;
            if (b.bond > 0) token.safeTransfer(b.owner, b.bond);
        }
        emit Settled(id, passed, v.artifactHash, v.beforeCount, v.afterCount, v.newViolations, signer, paid);
    }

    /// @notice Anyone can expire a claim whose window passed without a verdict: the bond goes to the owner.
    function expireClaim(uint256 id) external nonReentrant {
        Bounty storage b = bounties[id];
        if (b.status != Status.Claimed) revert WrongStatus();
        if (block.timestamp <= b.claimedAt + CLAIM_WINDOW) revert ClaimWindowOpen();
        _expire(id, b);
    }

    // ---------------------------------------------------------------- admin

    function setVerifier(bytes32 checkId, address verifier, bool allowed) external onlyOwner {
        verifiers[checkId][verifier] = allowed;
        emit VerifierSet(checkId, verifier, allowed);
    }

    function setFee(uint256 feeBps_, address treasury_) external onlyOwner {
        if (feeBps_ > MAX_FEE_BPS) revert FeeTooHigh();
        if (treasury_ == address(0)) revert InvalidParams();
        feeBps = feeBps_;
        treasury = treasury_;
        emit FeeSet(feeBps_, treasury_);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ---------------------------------------------------------------- views

    function mandateDigest(address operator, address sessionKey, uint256 budget, uint256 maxBondPerClaim, uint64 expiry)
        public
        view
        returns (bytes32)
    {
        return _hashTypedDataV4(
            keccak256(abi.encode(MANDATE_TYPEHASH, operator, sessionKey, budget, maxBondPerClaim, expiry))
        );
    }

    function verdictDigest(Verdict calldata v) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    VERDICT_TYPEHASH,
                    v.bountyId,
                    v.checkId,
                    v.targetHash,
                    v.artifactHash,
                    v.beforeCount,
                    v.afterCount,
                    v.newViolations,
                    v.issuedAt
                )
            )
        );
    }

    /// @notice Worst case a compromised session key can lose: its unlocked budget (it can only
    ///         lock bonds, never withdraw).
    function maxLoss(address sessionKey) external view returns (uint256) {
        Mandate storage m = mandates[sessionKey];
        if (!m.active || block.timestamp >= m.expiry) return 0;
        return m.budget;
    }

    // ---------------------------------------------------------------- internal

    function _expire(uint256 id, Bounty storage b) internal {
        address key = b.claimant;
        b.status = Status.Open;
        b.claimant = address(0);
        b.claimedAt = 0;
        if (b.bond > 0) token.safeTransfer(b.owner, b.bond);
        emit ClaimExpired(id, key, b.bond);
    }

    /// @dev Bond goes back into the mandate if it is still usable, otherwise straight to the operator.
    function _returnBond(Mandate storage m, uint256 bond) internal {
        if (bond == 0) return;
        if (m.active && block.timestamp < m.expiry) {
            m.budget += bond;
        } else {
            token.safeTransfer(m.operator, bond);
        }
    }
}
