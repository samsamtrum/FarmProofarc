// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {FarmProofPassportTestBase} from "./FarmProofPassport.Base.t.sol";
import {FarmProofPassport} from "../FarmProofPassport.sol";

contract FarmProofPassportFuzzTest is FarmProofPassportTestBase {
    uint256 internal constant SECP_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;

    function testFuzz_ValidSubmitRoundTrips(
        uint16 score,
        uint8 tier,
        uint16 version,
        uint64 gasSpent,
        bytes32 evidence,
        uint40 issuedAt,
        uint64 deadlineExtra
    ) public {
        score = uint16(bound(score, 0, 1000));
        tier = uint8(bound(tier, 1, 3));
        issuedAt = uint40(bound(issuedAt, 1, block.timestamp));
        deadlineExtra = uint64(bound(deadlineExtra, 0, type(uint32).max));

        FarmProofPassport.Score memory s = _score(alice, 0, issuedAt);
        s.score = score;
        s.tier = tier;
        s.version = version;
        s.gasSpentUsd6 = gasSpent;
        s.evidenceHash = evidence;
        s.deadline = uint64(block.timestamp) + deadlineExtra;

        vm.expectEmit(true, false, false, true, address(passport));
        emit PassportUpdated(alice, score, tier, 0, evidence);
        _submitSigned(s);

        FarmProofPassport.Passport memory p = passport.getPassport(alice);
        assertEq(p.score, score);
        assertEq(uint8(p.tier), tier);
        assertEq(p.version, version);
        assertEq(p.gasSpentUsd6, gasSpent);
        assertEq(p.evidenceHash, evidence);
        assertEq(p.issuedAt, issuedAt);
        assertEq(p.updatedAt, block.timestamp);
        assertEq(passport.nonces(alice), 1);
    }

    function testFuzz_ScoreAbove1000Reverts(uint16 score) public {
        score = uint16(bound(score, 1001, type(uint16).max));
        FarmProofPassport.Score memory s = _defaultScore(alice);
        s.score = score;
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.InvalidScore.selector, score));
        passport.submitScore(s, sig);
    }

    function testFuzz_InvalidTierReverts(uint8 tier) public {
        vm.assume(tier == 0 || tier > 3);
        FarmProofPassport.Score memory s = _defaultScore(alice);
        s.tier = tier;
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.InvalidTier.selector, tier));
        passport.submitScore(s, sig);
    }

    function testFuzz_WrongNonceReverts(uint64 nonce) public {
        vm.assume(nonce != 0);
        FarmProofPassport.Score memory s = _score(alice, nonce, uint40(block.timestamp - 1));
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.InvalidNonce.selector, uint64(0), nonce));
        passport.submitScore(s, sig);
    }

    function testFuzz_ExpiredDeadlineReverts(uint64 deadline, uint32 late) public {
        late = uint32(bound(late, 1, 365 days));
        deadline = uint64(bound(deadline, 0, T0 - 1));
        FarmProofPassport.Score memory s = _defaultScore(alice);
        s.deadline = deadline;
        bytes memory sig = _sign(s, signerPk);
        skip(late);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.SignatureExpired.selector, deadline));
        passport.submitScore(s, sig);
    }

    function testFuzz_FutureIssuedAtReverts(uint40 ahead) public {
        ahead = uint40(bound(ahead, 1, type(uint32).max));
        FarmProofPassport.Score memory s = _score(alice, 0, uint40(block.timestamp) + ahead);
        s.deadline = type(uint64).max;
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.IssuedAtInFuture.selector, s.issuedAt));
        passport.submitScore(s, sig);
    }

    function testFuzz_IssuedAtStrictlyIncreases(uint40 first, uint40 second) public {
        first = uint40(bound(first, 1, block.timestamp));
        second = uint40(bound(second, 0, block.timestamp));
        _submitSigned(_score(alice, 0, first));

        FarmProofPassport.Score memory s = _score(alice, 1, second);
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        if (second <= first) {
            vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.IssuedAtNotNewer.selector, first, second));
            passport.submitScore(s, sig);
            assertEq(passport.getPassport(alice).issuedAt, first);
        } else {
            passport.submitScore(s, sig);
            assertEq(passport.getPassport(alice).issuedAt, second);
        }
    }

    function testFuzz_WrongKeyRejected(uint256 pk) public {
        pk = bound(pk, 1, SECP_N - 1);
        vm.assume(pk != signerPk);
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _sign(s, pk);
        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, sig);
    }

    function testFuzz_WrongDomainRejected(uint256 chainId, address verifying) public {
        vm.assume(chainId != block.chainid || verifying != address(passport));
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _signFor(s, signerPk, chainId, verifying);
        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, sig);
    }

    function testFuzz_NonWalletCallerRejected(address caller) public {
        vm.assume(caller != alice);
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _sign(s, signerPk);
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.CallerNotWallet.selector, caller, alice));
        passport.submitScore(s, sig);
    }

    function testFuzz_NonceCountsAcceptedSubmissions(uint8 n) public {
        n = uint8(bound(n, 1, 12));
        for (uint256 i; i < n; ++i) {
            skip(1);
            _submitSigned(_score(alice, uint64(i), uint40(block.timestamp)));
        }
        assertEq(passport.nonces(alice), n);
    }

    function testFuzz_IsEligibleMatchesModel(uint16 score, uint8 tier, uint16 minScore, uint40 maxAge, uint32 elapsed)
        public
    {
        score = uint16(bound(score, 0, 1000));
        tier = uint8(bound(tier, 1, 3));
        maxAge = uint40(bound(maxAge, 0, 10 * 365 days));
        _submitSigned(_withScoreTier(alice, score, tier, uint40(block.timestamp - 1)));
        uint40 issuedAt = uint40(block.timestamp - 1);
        skip(bound(elapsed, 0, 10 * 365 days));

        bool expected = tier != 3 && score >= minScore && (maxAge == 0 || block.timestamp - issuedAt <= maxAge);
        assertEq(passport.isEligible(alice, minScore, maxAge), expected);
    }

    function _withScoreTier(address w, uint16 score, uint8 tier, uint40 issuedAt)
        internal
        view
        returns (FarmProofPassport.Score memory s)
    {
        s = _score(w, 0, issuedAt);
        s.score = score;
        s.tier = tier;
    }
}
