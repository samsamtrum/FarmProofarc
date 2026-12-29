// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {FarmProofPassportTestBase} from "./FarmProofPassport.Base.t.sol";
import {FarmProofPassport} from "../FarmProofPassport.sol";

contract FarmProofPassportViewTest is FarmProofPassportTestBase {
    function _submitWith(address w, uint16 score, uint8 tier, uint40 issuedAt) internal {
        FarmProofPassport.Score memory s = _score(w, passport.nonces(w), issuedAt);
        s.score = score;
        s.tier = tier;
        _submitSigned(s);
    }

    function test_AbsentWalletHasEmptyPassport() public view {
        FarmProofPassport.Passport memory p = passport.getPassport(alice);
        assertEq(p.score, 0);
        assertEq(uint8(p.tier), 0);
        assertEq(p.issuedAt, 0);
        assertEq(p.updatedAt, 0);
        assertEq(p.evidenceHash, bytes32(0));
        assertFalse(passport.hasPassport(alice));
        assertFalse(passport.isEligible(alice, 0, 0));
    }

    function test_HasPassportTrueForAnyTierIncludingSybil() public {
        _submitWith(alice, 1, 3, uint40(block.timestamp - 1));
        assertTrue(passport.hasPassport(alice));
    }

    function test_IsEligibleByTier() public {
        _submitWith(alice, 500, 1, uint40(block.timestamp - 1));
        _submitWith(bob, 500, 2, uint40(block.timestamp - 1));
        address carol = makeAddr("carol");
        _submitWith(carol, 500, 3, uint40(block.timestamp - 1));
        assertTrue(passport.isEligible(alice, 0, 0));
        assertTrue(passport.isEligible(bob, 0, 0));
        assertFalse(passport.isEligible(carol, 0, 0));
    }

    function test_IsEligibleMinScoreInclusive() public {
        _submitWith(alice, 500, 1, uint40(block.timestamp - 1));
        assertTrue(passport.isEligible(alice, 499, 0));
        assertTrue(passport.isEligible(alice, 500, 0));
        assertFalse(passport.isEligible(alice, 501, 0));
    }

    function test_IsEligibleMaxAgeBoundary() public {
        uint40 issued = uint40(block.timestamp - 100);
        _submitWith(alice, 500, 1, issued);
        assertTrue(passport.isEligible(alice, 0, 100)); // age == maxAge accepted
        assertTrue(passport.isEligible(alice, 0, 101));
        assertFalse(passport.isEligible(alice, 0, 99));
        skip(1);
        assertFalse(passport.isEligible(alice, 0, 100));
        assertTrue(passport.isEligible(alice, 0, 101));
    }

    function test_IsEligibleMaxAgeZeroDisablesLimit() public {
        _submitWith(alice, 500, 1, uint40(block.timestamp - 1));
        skip(3650 days);
        assertTrue(passport.isEligible(alice, 0, 0));
        assertFalse(passport.isEligible(alice, 0, 1));
    }

    function test_FreshnessMeasuredFromIssuedAtNotUpdatedAt() public {
        _submitWith(alice, 500, 1, uint40(block.timestamp - 1000)); // updatedAt == now
        assertFalse(passport.isEligible(alice, 0, 500));
        assertTrue(passport.isEligible(alice, 0, 1000));
    }

    function test_IsEligibleIgnoresPauseState() public {
        _submitWith(alice, 500, 1, uint40(block.timestamp - 1));
        vm.prank(owner);
        passport.pause();
        assertTrue(passport.isEligible(alice, 500, 10));
    }

    function test_GetPassportsBatchOrderDuplicatesAndAbsent() public {
        _submitWith(alice, 111, 1, uint40(block.timestamp - 1));
        _submitWith(bob, 222, 2, uint40(block.timestamp - 1));
        address nobody = makeAddr("nobody");

        address[] memory ws = new address[](5);
        ws[0] = bob;
        ws[1] = nobody;
        ws[2] = alice;
        ws[3] = bob;
        ws[4] = alice;
        FarmProofPassport.Passport[] memory ps = passport.getPassports(ws);
        assertEq(ps.length, 5);
        assertEq(ps[0].score, 222);
        assertEq(uint8(ps[0].tier), 2);
        assertEq(ps[1].score, 0);
        assertEq(uint8(ps[1].tier), 0);
        assertEq(ps[2].score, 111);
        assertEq(ps[3].score, 222);
        assertEq(ps[4].score, 111);
        for (uint256 i; i < ws.length; ++i) {
            assertEq(abi.encode(ps[i]), abi.encode(passport.getPassport(ws[i])));
        }
    }

    function test_GetPassportsEmpty() public view {
        address[] memory ws = new address[](0);
        assertEq(passport.getPassports(ws).length, 0);
    }

    function test_ScoreTypehashMatchesSpec() public view {
        assertEq(
            passport.SCORE_TYPEHASH(),
            keccak256(
                "Score(address wallet,uint16 score,uint8 tier,uint16 version,uint64 gasSpentUsd6,bytes32 evidenceHash,uint40 issuedAt,uint64 nonce,uint64 deadline)"
            )
        );
    }
}
