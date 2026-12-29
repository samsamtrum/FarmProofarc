// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {FarmProofPassport} from "../FarmProofPassport.sol";

abstract contract FarmProofPassportTestBase is Test {
    FarmProofPassport internal passport;

    address internal owner = makeAddr("owner");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal signerAddr;
    uint256 internal signerPk;

    uint256 internal constant T0 = 1_700_000_000;
    bytes32 internal constant EVIDENCE = keccak256("evidence");
    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    event PassportUpdated(address indexed wallet, uint16 score, uint8 tier, uint64 nonce, bytes32 evidenceHash);
    event SignerUpdated(address indexed oldSigner, address indexed newSigner);

    function setUp() public virtual {
        vm.warp(T0);
        (signerAddr, signerPk) = makeAddrAndKey("signer");
        passport = new FarmProofPassport(owner, signerAddr);
    }

    /// @dev A valid default payload: score 500, tier Real, issuedAt = now - 10, deadline = now + 1 day.
    function _score(address w, uint64 nonce, uint40 issuedAt) internal view returns (FarmProofPassport.Score memory) {
        return FarmProofPassport.Score({
            wallet: w,
            score: 500,
            tier: 1,
            version: 1,
            gasSpentUsd6: 1_234_567,
            evidenceHash: EVIDENCE,
            issuedAt: issuedAt,
            nonce: nonce,
            deadline: uint64(block.timestamp + 1 days)
        });
    }

    function _defaultScore(address w) internal view returns (FarmProofPassport.Score memory) {
        return _score(w, passport.nonces(w), uint40(block.timestamp - 10));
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

    /// @dev Independently computed EIP-712 digest for an arbitrary domain.
    function _digest(FarmProofPassport.Score memory s, uint256 chainId, address verifying)
        internal
        view
        returns (bytes32)
    {
        bytes32 domain =
            keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("FarmProofPassport"), keccak256("1"), chainId, verifying));
        return keccak256(abi.encodePacked("\x19\x01", domain, _structHash(s)));
    }

    function _sign(FarmProofPassport.Score memory s, uint256 pk) internal view returns (bytes memory) {
        return _signFor(s, pk, block.chainid, address(passport));
    }

    function _signFor(FarmProofPassport.Score memory s, uint256 pk, uint256 chainId, address verifying)
        internal
        view
        returns (bytes memory)
    {
        (uint8 v, bytes32 r, bytes32 ss) = vm.sign(pk, _digest(s, chainId, verifying));
        return abi.encodePacked(r, ss, v);
    }

    /// @dev Sign with the current scorer and submit as the payload's wallet.
    function _submitSigned(FarmProofPassport.Score memory s) internal {
        bytes memory sig = _sign(s, signerPk);
        vm.prank(s.wallet);
        passport.submitScore(s, sig);
    }
}
