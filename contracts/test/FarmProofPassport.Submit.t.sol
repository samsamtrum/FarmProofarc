// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {FarmProofPassportTestBase} from "./FarmProofPassport.Base.t.sol";
import {FarmProofPassport} from "../FarmProofPassport.sol";

contract FarmProofPassportSubmitTest is FarmProofPassportTestBase {
    // ---------- happy path ----------

    function test_SubmitStoresPassport() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        s.score = 777;
        s.tier = 2;
        s.version = 3;
        s.gasSpentUsd6 = 42e6;
        _submitSigned(s);

        FarmProofPassport.Passport memory p = passport.getPassport(alice);
        assertEq(p.score, 777);
        assertEq(uint8(p.tier), 2);
        assertEq(p.version, 3);
        assertEq(p.issuedAt, s.issuedAt);
        assertEq(p.updatedAt, block.timestamp);
        assertEq(p.gasSpentUsd6, 42e6);
        assertEq(p.evidenceHash, EVIDENCE);
        assertEq(passport.nonces(alice), 1);
        assertTrue(passport.hasPassport(alice));
    }

    function test_SubmitEmitsPassportUpdated() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _sign(s, signerPk);
        vm.expectEmit(true, false, false, true, address(passport));
        emit PassportUpdated(alice, s.score, s.tier, 0, EVIDENCE);
        vm.prank(alice);
        passport.submitScore(s, sig);
    }

    function test_EventCarriesConsumedNonce() public {
        _submitSigned(_defaultScore(alice));
        FarmProofPassport.Score memory s = _score(alice, 1, uint40(block.timestamp - 5));
        bytes memory sig = _sign(s, signerPk);
        vm.expectEmit(true, false, false, true, address(passport));
        emit PassportUpdated(alice, s.score, s.tier, 1, EVIDENCE);
        vm.prank(alice);
        passport.submitScore(s, sig);
    }

    function test_UpdateOverwritesPassportAndIncrementsNonce() public {
        _submitSigned(_defaultScore(alice));
        skip(100);
        FarmProofPassport.Score memory s = _score(alice, 1, uint40(block.timestamp - 1));
        s.score = 10;
        s.tier = 3;
        _submitSigned(s);

        FarmProofPassport.Passport memory p = passport.getPassport(alice);
        assertEq(p.score, 10);
        assertEq(uint8(p.tier), 3);
        assertEq(p.updatedAt, block.timestamp);
        assertEq(passport.nonces(alice), 2);
    }

    function test_BoundaryValuesAccepted() public {
        // score 1000, deadline == now, issuedAt == now, tier 3
        FarmProofPassport.Score memory s = _score(alice, 0, uint40(block.timestamp));
        s.score = 1000;
        s.tier = 3;
        s.deadline = uint64(block.timestamp);
        _submitSigned(s);
        assertEq(passport.getPassport(alice).score, 1000);
    }

    function test_ScoreZeroAccepted() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        s.score = 0;
        _submitSigned(s);
        assertTrue(passport.hasPassport(alice));
    }

    function test_WalletsHaveIndependentNonces() public {
        _submitSigned(_defaultScore(alice));
        assertEq(passport.nonces(bob), 0);
        _submitSigned(_defaultScore(bob));
        assertEq(passport.nonces(alice), 1);
        assertEq(passport.nonces(bob), 1);
    }

    // ---------- revert paths ----------

    function test_RevertWhen_CallerNotWallet() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _sign(s, signerPk);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.CallerNotWallet.selector, bob, alice));
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_WrongNonceTooHigh() public {
        FarmProofPassport.Score memory s = _score(alice, 1, uint40(block.timestamp - 10));
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.InvalidNonce.selector, uint64(0), uint64(1)));
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_NonceStale() public {
        _submitSigned(_defaultScore(alice));
        FarmProofPassport.Score memory s = _score(alice, 0, uint40(block.timestamp - 5));
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.InvalidNonce.selector, uint64(1), uint64(0)));
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_DeadlineExpired() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        s.deadline = uint64(block.timestamp);
        bytes memory sig = _sign(s, signerPk);
        skip(1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.SignatureExpired.selector, s.deadline));
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_IssuedAtInFuture() public {
        FarmProofPassport.Score memory s = _score(alice, 0, uint40(block.timestamp + 1));
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.IssuedAtInFuture.selector, s.issuedAt));
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_IssuedAtZeroOnFirstSubmit() public {
        FarmProofPassport.Score memory s = _score(alice, 0, 0);
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.IssuedAtNotNewer.selector, uint40(0), uint40(0)));
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_IssuedAtEqualToStored() public {
        FarmProofPassport.Score memory first = _defaultScore(alice);
        _submitSigned(first);
        FarmProofPassport.Score memory s = _score(alice, 1, first.issuedAt);
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(FarmProofPassport.IssuedAtNotNewer.selector, first.issuedAt, first.issuedAt)
        );
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_IssuedAtOlderThanStored() public {
        FarmProofPassport.Score memory first = _defaultScore(alice);
        _submitSigned(first);
        FarmProofPassport.Score memory s = _score(alice, 1, first.issuedAt - 1);
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(FarmProofPassport.IssuedAtNotNewer.selector, first.issuedAt, first.issuedAt - 1)
        );
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_ScoreAbove1000() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        s.score = 1001;
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.InvalidScore.selector, uint16(1001)));
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_TierNone() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        s.tier = 0;
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.InvalidTier.selector, uint8(0)));
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_TierAbove3() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        s.tier = 4;
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.InvalidTier.selector, uint8(4)));
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_TierMaxUint8() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        s.tier = 255;
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.InvalidTier.selector, uint8(255)));
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_PausedThenWorksAfterUnpause() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _sign(s, signerPk);
        vm.prank(owner);
        passport.pause();
        vm.prank(alice);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        passport.submitScore(s, sig);
        assertEq(passport.nonces(alice), 0);

        vm.prank(owner);
        passport.unpause();
        vm.prank(alice);
        passport.submitScore(s, sig);
        assertEq(passport.nonces(alice), 1);
    }

    // ---------- signature validity ----------

    function test_RevertWhen_SignedByWrongSigner() public {
        (, uint256 badPk) = makeAddrAndKey("attacker");
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _sign(s, badPk);
        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_SignedForOtherChain() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _signFor(s, signerPk, block.chainid + 1, address(passport));
        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_SignedForOtherContract() public {
        FarmProofPassport other = new FarmProofPassport(owner, signerAddr);
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _signFor(s, signerPk, block.chainid, address(other));
        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, sig);
        // ...but that signature is valid on the contract it was meant for
        vm.prank(alice);
        other.submitScore(s, sig);
        assertTrue(other.hasPassport(alice));
    }

    function test_DomainMatchesIndependentComputation() public view {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes32 expectedDomain = keccak256(
            abi.encode(
                DOMAIN_TYPEHASH, keccak256("FarmProofPassport"), keccak256("1"), block.chainid, address(passport)
            )
        );
        assertEq(passport.domainSeparator(), expectedDomain);
        assertEq(_digest(s, block.chainid, address(passport)), keccak256(abi.encodePacked("\x19\x01", expectedDomain, _structHash(s))));
    }

    function test_DomainSeparatorTracksChainId() public {
        bytes32 before_ = passport.domainSeparator();
        vm.chainId(block.chainid + 1);
        assertNotEq(passport.domainSeparator(), before_);
        // and a signature made for the old chain no longer validates
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _signFor(s, signerPk, block.chainid - 1, address(passport));
        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_PayloadTamperedAfterSigning() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _sign(s, signerPk);
        s.score = 900; // signed 500
        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_EvidenceTamperedAfterSigning() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _sign(s, signerPk);
        s.evidenceHash = keccak256("other");
        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, sig);
    }

    function test_RevertWhen_SignatureEmptyOrMalformed() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, "");
        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, hex"1234");
    }

    function test_RevertWhen_HighSMalleatedSignature() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        (uint8 v, bytes32 r, bytes32 ss) = vm.sign(signerPk, _digest(s, block.chainid, address(passport)));
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes memory mal = abi.encodePacked(r, bytes32(n - uint256(ss)), v == 27 ? uint8(28) : uint8(27));
        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, mal);
    }

    function test_ReplayRejected() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        passport.submitScore(s, sig);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.InvalidNonce.selector, uint64(1), uint64(0)));
        passport.submitScore(s, sig);
        assertEq(passport.nonces(alice), 1);
    }

    function test_SignatureForAliceCannotBeUsedByBob() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _sign(s, signerPk);
        // bob rewrites wallet to himself -> signature no longer matches
        s.wallet = bob;
        vm.prank(bob);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, sig);
    }

    function test_FailedSubmitDoesNotMutateState() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        s.score = 2000;
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert();
        passport.submitScore(s, sig);
        assertEq(passport.nonces(alice), 0);
        assertFalse(passport.hasPassport(alice));
    }

    function test_ValidationOrder_CallerBeforeNonceBeforeDeadline() public {
        FarmProofPassport.Score memory s = _score(alice, 5, 0);
        s.deadline = 0;
        s.score = 2000;
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.CallerNotWallet.selector, bob, alice));
        passport.submitScore(s, "");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.InvalidNonce.selector, uint64(0), uint64(5)));
        passport.submitScore(s, "");
        s.nonce = 0;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.SignatureExpired.selector, uint64(0)));
        passport.submitScore(s, "");
    }
}
