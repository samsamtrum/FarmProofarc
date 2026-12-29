// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";

/// @title FarmProof Contribution Passport
/// @notice Non-transferable registry of backend-attested contribution scores.
/// @dev Non-upgradeable; built against OpenZeppelin Contracts 5.6.1 and the project's
/// Solidity 0.8.28 / Cancun configuration. No token, delegation, fee or value-transfer
/// functionality exists. Ordinary native-value transfers revert; forcibly credited
/// native value or unsolicited tokens cannot be prevented or recovered.
contract FarmProofPassport is Ownable2Step, Pausable, EIP712 {
    /// @notice Contribution classes; None denotes the absence of a Passport.
    enum Tier {
        None,
        Real,
        Mixed,
        SuspectedSybil
    }

    /// @notice Latest accepted attestation for a wallet.
    /// @param score Contribution score in the inclusive range 0..1000.
    /// @param tier Backend-assigned contribution class.
    /// @param version Scoring model version.
    /// @param issuedAt Backend attestation timestamp in Unix seconds.
    /// @param updatedAt Onchain acceptance timestamp in Unix seconds.
    /// @param gasSpentUsd6 Backend-measured gas costs in USD with six decimals.
    /// @param evidenceHash Hash of the full offchain evidence report.
    struct Passport {
        uint16 score;
        Tier tier;
        uint16 version;
        uint40 issuedAt;
        uint40 updatedAt;
        uint64 gasSpentUsd6;
        bytes32 evidenceHash;
    }

    /// @notice EIP-712 Score payload signed by the current scorer.
    /// @param wallet The only account allowed to submit this attestation.
    /// @param score Contribution score in the inclusive range 0..1000.
    /// @param tier Numeric Tier value: 1 Real, 2 Mixed, 3 SuspectedSybil.
    /// @param version Scoring model version.
    /// @param gasSpentUsd6 Backend-measured gas costs in USD with six decimals.
    /// @param evidenceHash Hash of the full offchain evidence report.
    /// @param issuedAt Backend timestamp, strictly newer than the stored timestamp.
    /// @param nonce Expected wallet nonce; the first accepted nonce is zero.
    /// @param deadline Last Unix second at which the attestation may be accepted.
    struct Score {
        address wallet;
        uint16 score;
        uint8 tier;
        uint16 version;
        uint64 gasSpentUsd6;
        bytes32 evidenceHash;
        uint40 issuedAt;
        uint64 nonce;
        uint64 deadline;
    }

    /// @notice Canonical EIP-712 type hash, including field order and widths.
    bytes32 public constant SCORE_TYPEHASH = keccak256(
        "Score(address wallet,uint16 score,uint8 tier,uint16 version,uint64 gasSpentUsd6,bytes32 evidenceHash,uint40 issuedAt,uint64 nonce,uint64 deadline)"
    );

    mapping(address => Passport) private _passports;

    /// @notice Next expected attestation nonce for each wallet, initially zero.
    mapping(address => uint64) public nonces;

    /// @notice Current EOA or ERC-1271 scorer authorized to attest scores.
    address public signer;

    /// @notice Caller is not the wallet named in the signed payload.
    error CallerNotWallet(address caller, address wallet);
    /// @notice Payload nonce is not the wallet's next expected nonce.
    error InvalidNonce(uint64 expected, uint64 supplied);
    /// @notice The signed deadline has passed.
    error SignatureExpired(uint64 deadline);
    /// @notice Backend timestamp is later than the current block timestamp.
    error IssuedAtInFuture(uint40 issuedAt);
    /// @notice Backend timestamp does not advance beyond the stored timestamp.
    error IssuedAtNotNewer(uint40 previousIssuedAt, uint40 suppliedIssuedAt);
    /// @notice Score exceeds the maximum allowed value of 1000.
    error InvalidScore(uint16 score);
    /// @notice Tier is None or outside the defined enum range.
    error InvalidTier(uint8 tier);
    /// @notice Current signer did not validate the typed-data signature.
    error InvalidSignature();
    /// @notice The scorer address must be non-zero.
    error InvalidSigner(address signerAddress);
    /// @notice Ownership renunciation is intentionally disabled.
    error RenounceOwnershipDisabled();

    /// @notice A wallet created or updated its Passport.
    /// @param wallet Wallet whose Passport was written.
    /// @param score Accepted contribution score.
    /// @param tier Accepted numeric Tier value.
    /// @param nonce Consumed nonce, not the next expected nonce.
    /// @param evidenceHash Hash of the signed evidence report.
    event PassportUpdated(address indexed wallet, uint16 score, uint8 tier, uint64 nonce, bytes32 evidenceHash);

    /// @notice The authorized scorer changed.
    /// @param oldSigner Previous scorer; zero during construction.
    /// @param newSigner Newly authorized scorer.
    event SignerUpdated(address indexed oldSigner, address indexed newSigner);

    /// @notice Establishes ownership, scorer and the EIP-712 domain.
    /// @param initialOwner Non-zero administrator, validated by Ownable.
    /// @param initialSigner Non-zero EOA or ERC-1271 scorer.
    constructor(address initialOwner, address initialSigner)
        Ownable(initialOwner)
        EIP712("FarmProofPassport", "1")
    {
        if (initialSigner == address(0)) revert InvalidSigner(initialSigner);
        signer = initialSigner;
        emit SignerUpdated(address(0), initialSigner);
    }

    /// @notice Creates or updates only the caller's own Passport with a signed score.
    /// @dev Deadline equality is accepted. issuedAt must be non-future and strictly
    /// greater than the stored value (initially zero). All checks precede writes.
    /// SignatureChecker uses safe ECDSA validation for EOAs and ERC-1271 for contracts.
    /// @param s Exact EIP-712 Score payload signed by the current scorer.
    /// @param sig Scorer's signature over the domain-separated payload.
    function submitScore(Score calldata s, bytes calldata sig) external whenNotPaused {
        if (msg.sender != s.wallet) revert CallerNotWallet(msg.sender, s.wallet);
        uint64 expectedNonce = nonces[s.wallet];
        if (s.nonce != expectedNonce) revert InvalidNonce(expectedNonce, s.nonce);
        if (block.timestamp > s.deadline) revert SignatureExpired(s.deadline);
        if (s.issuedAt > block.timestamp) revert IssuedAtInFuture(s.issuedAt);
        uint40 previousIssuedAt = _passports[s.wallet].issuedAt;
        if (s.issuedAt <= previousIssuedAt) revert IssuedAtNotNewer(previousIssuedAt, s.issuedAt);
        if (s.score > 1000) revert InvalidScore(s.score);
        if (s.tier == uint8(Tier.None) || s.tier > uint8(Tier.SuspectedSybil)) {
            revert InvalidTier(s.tier);
        }

        bytes32 structHash = keccak256(
            abi.encode(
                SCORE_TYPEHASH,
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
        if (!SignatureChecker.isValidSignatureNow(signer, _hashTypedDataV4(structHash), sig)) {
            revert InvalidSignature();
        }

        nonces[s.wallet] = expectedNonce + 1;
        _passports[s.wallet] = Passport({
            score: s.score,
            tier: Tier(s.tier),
            version: s.version,
            issuedAt: s.issuedAt,
            updatedAt: SafeCast.toUint40(block.timestamp),
            gasSpentUsd6: s.gasSpentUsd6,
            evidenceHash: s.evidenceHash
        });
        emit PassportUpdated(s.wallet, s.score, s.tier, s.nonce, s.evidenceHash);
    }

    /// @notice Rotates the scorer without altering any stored Passports or nonces.
    /// @dev Available while paused. Outstanding signatures require current-signer validation.
    /// @param newSigner Non-zero EOA or ERC-1271 scorer.
    function setSigner(address newSigner) external onlyOwner {
        if (newSigner == address(0)) revert InvalidSigner(newSigner);
        address oldSigner = signer;
        signer = newSigner;
        emit SignerUpdated(oldSigner, newSigner);
    }

    /// @notice Stops score submissions without disabling reads or owner administration.
    function pause() public onlyOwner {
        _pause();
    }

    /// @notice Resumes score submissions.
    function unpause() public onlyOwner {
        _unpause();
    }

    /// @notice Always reverts; ownership can only change through the two-step flow.
    function renounceOwnership() public override onlyOwner {
        revert RenounceOwnershipDisabled();
    }

    /// @notice Reads a wallet's latest Passport, or an all-zero record if absent.
    /// @param wallet Wallet to query.
    /// @return passport Stored Passport record.
    function getPassport(address wallet) external view returns (Passport memory passport) {
        return _passports[wallet];
    }

    /// @notice Checks whether a wallet has an accepted Passport, regardless of tier or age.
    /// @param wallet Wallet to query.
    /// @return exists True when the stored tier is not None.
    function hasPassport(address wallet) external view returns (bool exists) {
        return _passports[wallet].tier != Tier.None;
    }

    /// @notice Checks existence, non-Sybil tier, minimum score and optional freshness.
    /// @dev Freshness is measured from signed issuedAt, not submission updatedAt;
    /// an age exactly equal to maxAge is accepted. Reads work while paused.
    /// @param wallet Wallet to classify.
    /// @param minScore Inclusive minimum contribution score.
    /// @param maxAge Maximum attestation age in seconds; zero disables the age limit.
    /// @return eligible Whether all eligibility conditions hold.
    function isEligible(address wallet, uint16 minScore, uint40 maxAge) external view returns (bool eligible) {
        Passport storage passport = _passports[wallet];
        if (passport.tier == Tier.None || passport.tier == Tier.SuspectedSybil || passport.score < minScore) {
            return false;
        }
        return maxAge == 0 || block.timestamp - uint256(passport.issuedAt) <= uint256(maxAge);
    }

    /// @notice Batch-reads Passports in the input order, including duplicates and absent records.
    /// @dev Unbounded view: callers should choose batch sizes appropriate for RPC limits.
    /// @param wallets Wallets to query.
    /// @return passports Corresponding Passport records.
    function getPassports(address[] calldata wallets) external view returns (Passport[] memory passports) {
        uint256 length = wallets.length;
        passports = new Passport[](length);
        for (uint256 i = 0; i < length; ++i) {
            passports[i] = _passports[wallets[i]];
        }
    }

    /// @notice Returns the current chain- and contract-bound EIP-712 domain separator.
    /// @return separator Domain separator for name FarmProofPassport and version 1.
    function domainSeparator() external view returns (bytes32 separator) {
        return _domainSeparatorV4();
    }
}
