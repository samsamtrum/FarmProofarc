// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {FarmProofPassportTestBase} from "./FarmProofPassport.Base.t.sol";
import {FarmProofPassport} from "../FarmProofPassport.sol";

/// @dev Drives bounded valid submissions, time travel, pause toggles, signer
/// rotation (back and forth between two keys), and attempts to push native value in.
contract PassportHandler is Test {
    FarmProofPassport public passport;
    address public owner;
    uint256 public pkA;
    uint256 public pkB;
    address public addrA;
    address public addrB;
    bool public useA = true;

    address[] public actors;
    mapping(address => uint64) public ghostAccepted;
    mapping(address => uint40) public ghostLastIssuedAt;
    uint256 public ethSendSuccesses;

    constructor(FarmProofPassport p, address owner_, uint256 pkA_, uint256 pkB_) {
        passport = p;
        owner = owner_;
        pkA = pkA_;
        pkB = pkB_;
        addrA = vm.addr(pkA_);
        addrB = vm.addr(pkB_);
        for (uint256 i; i < 3; ++i) {
            actors.push(makeAddr(string.concat("actor", vm.toString(i))));
        }
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function submit(uint256 actorSeed, uint16 score, uint8 tier, uint256 issuedSeed, bool wrongKey) external {
        address w = actors[actorSeed % actors.length];
        uint40 prev = passport.getPassport(w).issuedAt;
        if (prev >= block.timestamp) return;
        score = uint16(bound(score, 0, 1000));
        tier = uint8(bound(tier, 1, 3));
        uint40 issuedAt = uint40(bound(issuedSeed, uint256(prev) + 1, block.timestamp));

        FarmProofPassport.Score memory s = FarmProofPassport.Score({
            wallet: w,
            score: score,
            tier: tier,
            version: 1,
            gasSpentUsd6: 1,
            evidenceHash: keccak256(abi.encode(w, issuedAt)),
            issuedAt: issuedAt,
            nonce: passport.nonces(w),
            deadline: uint64(block.timestamp)
        });
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", passport.domainSeparator(), _structHash(s)));
        uint256 pk = (useA != wrongKey) ? pkA : pkB; // wrongKey flips to the non-current signer
        (uint8 v, bytes32 r, bytes32 ss) = vm.sign(pk, digest);
        vm.prank(w);
        try passport.submitScore(s, abi.encodePacked(r, ss, v)) {
            ghostAccepted[w] += 1;
            ghostLastIssuedAt[w] = issuedAt;
        } catch {}
    }

    function warp(uint256 dt) external {
        skip(bound(dt, 1, 2 days));
    }

    function togglePause() external {
        vm.startPrank(owner);
        if (passport.paused()) passport.unpause();
        else passport.pause();
        vm.stopPrank();
    }

    function rotateSigner() external {
        useA = !useA;
        vm.prank(owner);
        passport.setSigner(useA ? addrA : addrB);
    }

    function sendEth(uint256 amount) external {
        amount = bound(amount, 1, 10 ether);
        vm.deal(address(this), amount);
        (bool ok,) = address(passport).call{value: amount}("");
        if (ok) ethSendSuccesses++;
    }

    function _structHash(FarmProofPassport.Score memory s) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                passport.SCORE_TYPEHASH(),
                s.wallet,
                s.score,
                s.tier,
                s.version,
                s.gasSpentUsd6,
                s.evidenceHash,
                s.issuedAt,
                s.nonce,
                s.deadline
            )
        );
    }
}

contract FarmProofPassportInvariantTest is FarmProofPassportTestBase {
    PassportHandler internal handler;

    function setUp() public override {
        super.setUp();
        (, uint256 pkB) = makeAddrAndKey("signerB");
        // Re-deploy so signer A is the handler's key A.
        passport = new FarmProofPassport(owner, signerAddr);
        handler = new PassportHandler(passport, owner, signerPk, pkB);
        targetContract(address(handler));
    }

    /// PROPERTY: the Passport contract never holds native value.
    function invariant_ContractBalanceStaysZero() public view {
        assertEq(address(passport).balance, 0);
        assertEq(handler.ethSendSuccesses(), 0);
    }

    /// PROPERTY: nonce == number of accepted submissions per wallet.
    function invariant_NonceEqualsAcceptedSubmissions() public view {
        for (uint256 i; i < handler.actorCount(); ++i) {
            address a = handler.actors(i);
            assertEq(passport.nonces(a), handler.ghostAccepted(a));
        }
    }

    /// PROPERTY: stored passports are always valid (score<=1000, tier 1..3, issuedAt matches
    /// the last accepted one and never exceeds updatedAt) and absent iff nonce == 0.
    function invariant_StoredPassportsAreWellFormed() public view {
        for (uint256 i; i < handler.actorCount(); ++i) {
            address a = handler.actors(i);
            FarmProofPassport.Passport memory p = passport.getPassport(a);
            if (passport.nonces(a) == 0) {
                assertFalse(passport.hasPassport(a));
                continue;
            }
            assertTrue(passport.hasPassport(a));
            assertLe(p.score, 1000);
            assertGe(uint8(p.tier), 1);
            assertLe(uint8(p.tier), 3);
            assertEq(p.issuedAt, handler.ghostLastIssuedAt(a));
            assertLe(p.issuedAt, p.updatedAt);
            assertLe(p.updatedAt, block.timestamp);
        }
    }
}
