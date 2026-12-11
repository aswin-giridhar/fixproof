// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Fixproof} from "../src/Fixproof.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

contract FixproofTest is Test {
    Fixproof fp;
    MockUSD8 usd;

    address treasury = makeAddr("treasury");
    address owner = makeAddr("owner");
    address operator = makeAddr("operator");
    uint256 verifierPk = 0xA11CE;
    address verifier;
    uint256 sessionPk = 0xB0B;
    address session;

    bytes32 constant CHECK = keccak256("a11y-axe-v1");
    bytes32 constant TARGET = keccak256("original page");
    uint256 constant REWARD = 1_000_000; // 1 tUSD8
    uint256 constant BOND = 100_000; // 0.1 tUSD8

    function setUp() public {
        usd = new MockUSD8();
        fp = new Fixproof(usd, treasury, 100); // 1% fee
        verifier = vm.addr(verifierPk);
        session = vm.addr(sessionPk);
        fp.setVerifier(CHECK, verifier, true);
        usd.mint(owner, 10_000_000);
        usd.mint(operator, 10_000_000);
        vm.prank(owner);
        usd.approve(address(fp), type(uint256).max);
        vm.prank(operator);
        usd.approve(address(fp), type(uint256).max);
    }

    // ---------------------------------------------------------------- helpers

    function _bounty() internal returns (uint256 id) {
        vm.prank(owner);
        id = fp.createBounty(CHECK, TARGET, 14, 0, REWARD, BOND, uint64(block.timestamp + 1 days));
    }

    function _consent(address op, uint256 budget, uint256 maxBond, uint64 expiry) internal view returns (bytes memory) {
        bytes32 digest = fp.mandateDigest(op, session, budget, maxBond, expiry);
        (uint8 v, bytes32 r, bytes32 s_) = vm.sign(sessionPk, digest);
        return abi.encodePacked(r, s_, v);
    }

    function _mandate(uint256 budget, uint256 maxBond) internal {
        uint64 exp = uint64(block.timestamp + 1 hours);
        bytes memory sig = _consent(operator, budget, maxBond, exp);
        vm.prank(operator);
        fp.openMandate(session, budget, maxBond, exp, sig);
    }

    function _verdict(uint256 id, uint32 beforeC, uint32 afterC, uint32 newV)
        internal
        view
        returns (Fixproof.Verdict memory v)
    {
        v = Fixproof.Verdict({
            bountyId: id,
            checkId: CHECK,
            targetHash: TARGET,
            artifactHash: keccak256(abi.encode(id, afterC, newV)),
            beforeCount: beforeC,
            afterCount: afterC,
            newViolations: newV,
            issuedAt: uint64(block.timestamp)
        });
    }

    function _sign(uint256 pk, Fixproof.Verdict memory v) internal view returns (bytes memory) {
        (uint8 r_v, bytes32 r, bytes32 s) = vm.sign(pk, fp.verdictDigest(v));
        return abi.encodePacked(r, s, r_v);
    }

    function _claimed() internal returns (uint256 id) {
        id = _bounty();
        _mandate(300_000, BOND);
        vm.prank(session);
        fp.claim(id);
    }

    // ---------------------------------------------------------------- happy path

    function test_pass_paysOperatorMinusFee_andReturnsBondToMandate() public {
        uint256 id = _claimed();
        Fixproof.Verdict memory v = _verdict(id, 14, 0, 0);
        uint256 opBefore = usd.balanceOf(operator);
        fp.settle(id, v, _sign(verifierPk, v));
        assertEq(usd.balanceOf(operator) - opBefore, REWARD - REWARD / 100);
        assertEq(usd.balanceOf(treasury), REWARD / 100);
        (,,,,,,,, Fixproof.Status st,,) = fp.bounties(id);
        assertEq(uint8(st), uint8(Fixproof.Status.Paid));
        (, uint256 budget,,,) = fp.mandates(session);
        assertEq(budget, 300_000);
    }

    // ---------------------------------------------------------------- failures and edge cases

    function test_fail_noImprovement_slashesBondToOwner_andReopens() public {
        uint256 id = _claimed();
        Fixproof.Verdict memory v = _verdict(id, 14, 14, 0);
        uint256 ownerBefore = usd.balanceOf(owner);
        fp.settle(id, v, _sign(verifierPk, v));
        assertEq(usd.balanceOf(owner) - ownerBefore, BOND);
        (,,,,,,,, Fixproof.Status st, address claimant,) = fp.bounties(id);
        assertEq(uint8(st), uint8(Fixproof.Status.Open));
        assertEq(claimant, address(0));
        (, uint256 budget,,,) = fp.mandates(session);
        assertEq(budget, 200_000);
    }

    function test_fail_newViolations_slashes() public {
        uint256 id = _claimed();
        Fixproof.Verdict memory v = _verdict(id, 14, 0, 1);
        fp.settle(id, v, _sign(verifierPk, v));
        (,,,,,,,, Fixproof.Status st,,) = fp.bounties(id);
        assertEq(uint8(st), uint8(Fixproof.Status.Open));
    }

    function test_fail_aboveTargetMax_slashes() public {
        vm.prank(owner);
        uint256 id = fp.createBounty(CHECK, TARGET, 14, 2, REWARD, BOND, uint64(block.timestamp + 1 days));
        _mandate(300_000, BOND);
        vm.prank(session);
        fp.claim(id);
        Fixproof.Verdict memory v = _verdict(id, 14, 3, 0);
        fp.settle(id, v, _sign(verifierPk, v));
        (,,,,,,,, Fixproof.Status st,,) = fp.bounties(id);
        assertEq(uint8(st), uint8(Fixproof.Status.Open));
    }

    function test_revert_unregisteredVerifier() public {
        uint256 id = _claimed();
        Fixproof.Verdict memory v = _verdict(id, 14, 0, 0);
        bytes memory sig = _sign(0xBAD, v);
        vm.expectRevert(Fixproof.BadVerifier.selector);
        fp.settle(id, v, sig);
    }

    function test_revert_revokedVerifier() public {
        uint256 id = _claimed();
        fp.setVerifier(CHECK, verifier, false);
        Fixproof.Verdict memory v = _verdict(id, 14, 0, 0);
        bytes memory sig = _sign(verifierPk, v);
        vm.expectRevert(Fixproof.BadVerifier.selector);
        fp.settle(id, v, sig);
    }

    function test_revert_verdictForAnotherBounty() public {
        uint256 id = _claimed();
        Fixproof.Verdict memory v = _verdict(id + 1, 14, 0, 0);
        bytes memory sig = _sign(verifierPk, v);
        vm.expectRevert(Fixproof.WrongBounty.selector);
        fp.settle(id, v, sig);
    }

    function test_revert_wrongTarget() public {
        uint256 id = _claimed();
        Fixproof.Verdict memory v = _verdict(id, 14, 0, 0);
        v.targetHash = keccak256("other page");
        bytes memory sig = _sign(verifierPk, v);
        vm.expectRevert(Fixproof.WrongTarget.selector);
        fp.settle(id, v, sig);
    }

    function test_revert_reusedVerdict() public {
        uint256 id = _claimed();
        Fixproof.Verdict memory v = _verdict(id, 14, 14, 0); // fail → reopens
        bytes memory sig = _sign(verifierPk, v);
        fp.settle(id, v, sig);
        vm.prank(session);
        fp.claim(id);
        vm.expectRevert(Fixproof.VerdictUsed.selector);
        fp.settle(id, v, sig);
    }

    function test_revert_claimAfterRevoke_andRefund() public {
        uint256 id = _bounty();
        _mandate(300_000, BOND);
        uint256 opBefore = usd.balanceOf(operator);
        vm.prank(operator);
        fp.revokeMandate(session);
        assertEq(usd.balanceOf(operator) - opBefore, 300_000);
        assertEq(fp.maxLoss(session), 0);
        vm.prank(session);
        vm.expectRevert(Fixproof.MandateInactive.selector);
        fp.claim(id);
    }

    function test_revert_claimAfterMandateExpiry() public {
        uint256 id = _bounty();
        _mandate(300_000, BOND);
        vm.warp(block.timestamp + 2 hours);
        vm.prank(session);
        vm.expectRevert(Fixproof.MandateInactive.selector);
        fp.claim(id);
    }

    function test_revert_bondAboveCap() public {
        uint256 id = _bounty();
        _mandate(300_000, BOND - 1);
        vm.prank(session);
        vm.expectRevert(Fixproof.BondTooHigh.selector);
        fp.claim(id);
    }

    function test_revert_budgetExhausted() public {
        uint256 id1 = _bounty();
        uint256 id2 = _bounty();
        _mandate(BOND, BOND);
        vm.startPrank(session);
        fp.claim(id1);
        vm.expectRevert(Fixproof.BudgetExhausted.selector);
        fp.claim(id2);
        vm.stopPrank();
    }

    function test_revert_onlyOperatorRevokes() public {
        _mandate(300_000, BOND);
        vm.prank(session); // a stolen key cannot pull the budget
        vm.expectRevert(Fixproof.NotOperator.selector);
        fp.revokeMandate(session);
    }

    function test_expireClaim_afterWindow_bondToOwner() public {
        uint256 id = _claimed();
        vm.expectRevert(Fixproof.ClaimWindowOpen.selector);
        fp.expireClaim(id);
        vm.warp(block.timestamp + 15 minutes + 1);
        uint256 ownerBefore = usd.balanceOf(owner);
        fp.expireClaim(id);
        assertEq(usd.balanceOf(owner) - ownerBefore, BOND);
        Fixproof.Verdict memory v = _verdict(id, 14, 0, 0);
        bytes memory sig = _sign(verifierPk, v);
        vm.expectRevert(Fixproof.WrongStatus.selector);
        fp.settle(id, v, sig);
    }

    function test_reclaim_afterDeadline() public {
        uint256 id = _bounty();
        vm.prank(owner);
        vm.expectRevert(Fixproof.DeadlineNotReached.selector);
        fp.reclaim(id);
        vm.warp(block.timestamp + 1 days);
        uint256 ownerBefore = usd.balanceOf(owner);
        vm.prank(owner);
        fp.reclaim(id);
        assertEq(usd.balanceOf(owner) - ownerBefore, REWARD);
        vm.prank(owner);
        vm.expectRevert(Fixproof.WrongStatus.selector);
        fp.reclaim(id);
    }

    function test_revert_pausedBlocksClaim() public {
        uint256 id = _bounty();
        _mandate(300_000, BOND);
        fp.pause();
        vm.prank(session);
        vm.expectRevert();
        fp.claim(id);
    }

    function test_bondReturnsToOperator_whenMandateRevokedMidClaim() public {
        uint256 id = _claimed();
        vm.prank(operator);
        fp.revokeMandate(session);
        Fixproof.Verdict memory v = _verdict(id, 14, 0, 0);
        uint256 opBefore = usd.balanceOf(operator);
        fp.settle(id, v, _sign(verifierPk, v));
        assertEq(usd.balanceOf(operator) - opBefore, REWARD - REWARD / 100 + BOND);
    }

    function test_revert_strangerCannotSquatSessionKey() public {
        address attacker = makeAddr("attacker");
        usd.mint(attacker, 1_000_000);
        uint64 exp = uint64(block.timestamp + 1 hours);
        // A consent signed for the real operator cannot be replayed by anyone else...
        bytes memory sigForOperator = _consent(operator, 100_000, 100_000, exp);
        vm.startPrank(attacker);
        usd.approve(address(fp), type(uint256).max);
        vm.expectRevert(Fixproof.BadSessionSig.selector);
        fp.openMandate(session, 100_000, 100_000, exp, sigForOperator);
        // ...and a signature from a key the attacker holds is not the session key's.
        (uint8 v, bytes32 r, bytes32 s_) = vm.sign(0xBAD, keccak256("x"));
        vm.expectRevert(Fixproof.BadSessionSig.selector);
        fp.openMandate(session, 100_000, 100_000, exp, abi.encodePacked(r, s_, v));
        vm.stopPrank();
        _mandate(300_000, BOND); // the real operator still can
    }

    function test_revert_otherOperatorCannotRebindRevokedKey() public {
        _mandate(300_000, BOND);
        vm.prank(operator);
        fp.revokeMandate(session);
        address other = makeAddr("other");
        usd.mint(other, 1_000_000);
        uint64 exp = uint64(block.timestamp + 1 hours);
        bytes memory sig = _consent(other, 100_000, 100_000, exp); // even with the key's consent
        vm.startPrank(other);
        usd.approve(address(fp), type(uint256).max);
        vm.expectRevert(Fixproof.NotOperator.selector);
        fp.openMandate(session, 100_000, 100_000, exp, sig);
        vm.stopPrank();
    }

    function test_operatorRenewsExpiredMandate_refundsOldBudget() public {
        _mandate(300_000, BOND);
        vm.warp(block.timestamp + 2 hours);
        uint256 before = usd.balanceOf(operator);
        _mandate(200_000, BOND);
        assertEq(usd.balanceOf(operator), before + 300_000 - 200_000);
        (, uint256 budget,,, bool active) = fp.mandates(session);
        assertEq(budget, 200_000);
        assertTrue(active);
    }

    function test_settleStillWorksWhenPaused() public {
        uint256 id = _claimed();
        fp.pause();
        Fixproof.Verdict memory v = _verdict(id, 14, 0, 0);
        fp.settle(id, v, _sign(verifierPk, v));
        (,,,,,,,, Fixproof.Status st,,) = fp.bounties(id);
        assertEq(uint8(st), uint8(Fixproof.Status.Paid));
    }

    function test_revert_feeAboveMax() public {
        vm.expectRevert(Fixproof.FeeTooHigh.selector);
        fp.setFee(301, treasury);
    }
}
