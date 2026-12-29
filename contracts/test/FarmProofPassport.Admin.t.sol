// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {FarmProofPassportTestBase} from "./FarmProofPassport.Base.t.sol";
import {FarmProofPassport} from "../FarmProofPassport.sol";
import {MockERC1271Wallet} from "../test-helpers/MockERC1271Wallet.sol";

contract FarmProofPassportAdminTest is FarmProofPassportTestBase {
    event Paused(address account);
    event Unpaused(address account);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    // ---------- constructor ----------

    function test_ConstructorSetsState() public view {
        assertEq(passport.owner(), owner);
        assertEq(passport.signer(), signerAddr);
        assertEq(passport.pendingOwner(), address(0));
        assertFalse(passport.paused());
    }

    function test_ConstructorEmitsSignerUpdated() public {
        vm.expectEmit(true, true, false, false);
        emit SignerUpdated(address(0), signerAddr);
        new FarmProofPassport(owner, signerAddr);
    }

    function test_RevertWhen_ConstructorZeroSigner() public {
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.InvalidSigner.selector, address(0)));
        new FarmProofPassport(owner, address(0));
    }

    function test_RevertWhen_ConstructorZeroOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new FarmProofPassport(address(0), signerAddr);
    }

    // ---------- pause / unpause ----------

    function test_OwnerCanPauseAndUnpause() public {
        vm.expectEmit(false, false, false, true, address(passport));
        emit Paused(owner);
        vm.prank(owner);
        passport.pause();
        assertTrue(passport.paused());

        vm.expectEmit(false, false, false, true, address(passport));
        emit Unpaused(owner);
        vm.prank(owner);
        passport.unpause();
        assertFalse(passport.paused());
    }

    function test_RevertWhen_NonOwnerPauses() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        passport.pause();
    }

    function test_RevertWhen_NonOwnerUnpauses() public {
        vm.prank(owner);
        passport.pause();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        passport.unpause();
    }

    function test_RevertWhen_PauseTwiceOrUnpauseWhenNotPaused() public {
        vm.prank(owner);
        vm.expectRevert(Pausable.ExpectedPause.selector);
        passport.unpause();
        vm.startPrank(owner);
        passport.pause();
        vm.expectRevert(Pausable.EnforcedPause.selector);
        passport.pause();
        vm.stopPrank();
    }

    function test_ReadsAndAdminWorkWhilePaused() public {
        _submitSigned(_defaultScore(alice));
        vm.startPrank(owner);
        passport.pause();
        passport.setSigner(bob); // admin allowed
        vm.stopPrank();
        assertTrue(passport.hasPassport(alice));
        assertEq(passport.getPassport(alice).score, 500);
        assertTrue(passport.isEligible(alice, 0, 0));
        address[] memory ws = new address[](1);
        ws[0] = alice;
        assertEq(passport.getPassports(ws).length, 1);
    }

    // ---------- setSigner ----------

    function test_SetSignerUpdatesAndEmits() public {
        vm.expectEmit(true, true, false, false, address(passport));
        emit SignerUpdated(signerAddr, bob);
        vm.prank(owner);
        passport.setSigner(bob);
        assertEq(passport.signer(), bob);
    }

    function test_RevertWhen_SetSignerZero() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(FarmProofPassport.InvalidSigner.selector, address(0)));
        passport.setSigner(address(0));
    }

    function test_RevertWhen_NonOwnerSetsSigner() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        passport.setSigner(alice);
    }

    function test_SignerRotationInvalidatesOldSignatures() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory oldSig = _sign(s, signerPk);
        (address newSigner, uint256 newPk) = makeAddrAndKey("newSigner");
        vm.prank(owner);
        passport.setSigner(newSigner);

        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, oldSig);

        // new signer's signature over the same payload works
        bytes memory newSig = _sign(s, newPk);
        vm.prank(alice);
        passport.submitScore(s, newSig);
        assertEq(passport.nonces(alice), 1);
    }

    function test_SignerRotationKeepsExistingPassportsAndNonces() public {
        _submitSigned(_defaultScore(alice));
        FarmProofPassport.Passport memory before_ = passport.getPassport(alice);
        vm.prank(owner);
        passport.setSigner(bob);
        FarmProofPassport.Passport memory after_ = passport.getPassport(alice);
        assertEq(abi.encode(before_), abi.encode(after_));
        assertEq(passport.nonces(alice), 1);
    }

    // ---------- ERC-1271 ----------

    function test_Erc1271SignerAccepted() public {
        (address ctrl, uint256 ctrlPk) = makeAddrAndKey("controller");
        MockERC1271Wallet w = new MockERC1271Wallet(ctrl);
        vm.prank(owner);
        passport.setSigner(address(w));

        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _sign(s, ctrlPk);
        vm.prank(alice);
        passport.submitScore(s, sig);
        assertTrue(passport.hasPassport(alice));
    }

    function test_RevertWhen_Erc1271RejectsSignature() public {
        (address ctrl,) = makeAddrAndKey("controller");
        MockERC1271Wallet w = new MockERC1271Wallet(ctrl);
        vm.prank(owner);
        passport.setSigner(address(w));

        FarmProofPassport.Score memory s = _defaultScore(alice);
        // signed by the old EOA signer, not the wallet's controller
        bytes memory sig = _sign(s, signerPk);
        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, sig);
    }

    function test_Erc1271WalletSignatureBoundToDomain() public {
        (address ctrl, uint256 ctrlPk) = makeAddrAndKey("controller");
        MockERC1271Wallet w = new MockERC1271Wallet(ctrl);
        vm.prank(owner);
        passport.setSigner(address(w));
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _signFor(s, ctrlPk, block.chainid + 7, address(passport));
        vm.prank(alice);
        vm.expectRevert(FarmProofPassport.InvalidSignature.selector);
        passport.submitScore(s, sig);
    }

    // ---------- ownership ----------

    function test_RenounceOwnershipReverts() public {
        vm.prank(owner);
        vm.expectRevert(FarmProofPassport.RenounceOwnershipDisabled.selector);
        passport.renounceOwnership();
        assertEq(passport.owner(), owner);
    }

    function test_RevertWhen_NonOwnerRenounces() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        passport.renounceOwnership();
    }

    function test_TwoStepOwnershipTransfer() public {
        vm.expectEmit(true, true, false, false, address(passport));
        emit OwnershipTransferStarted(owner, bob);
        vm.prank(owner);
        passport.transferOwnership(bob);
        assertEq(passport.owner(), owner);
        assertEq(passport.pendingOwner(), bob);

        // pending owner has no powers yet
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        passport.pause();

        vm.expectEmit(true, true, false, false, address(passport));
        emit OwnershipTransferred(owner, bob);
        vm.prank(bob);
        passport.acceptOwnership();
        assertEq(passport.owner(), bob);
        assertEq(passport.pendingOwner(), address(0));

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, owner));
        passport.pause();
        vm.prank(bob);
        passport.pause();
        assertTrue(passport.paused());
    }

    function test_RevertWhen_NonPendingAcceptsOwnership() public {
        vm.prank(owner);
        passport.transferOwnership(bob);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        passport.acceptOwnership();
    }

    function test_RevertWhen_NonOwnerTransfersOwnership() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        passport.transferOwnership(alice);
    }

    // ---------- native value ----------

    function test_NativeValueTransfersRevert() public {
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        (bool ok,) = address(passport).call{value: 1 ether}("");
        assertFalse(ok);
        vm.prank(alice);
        (ok,) = address(passport).call{value: 1 ether}(abi.encodeWithSignature("nonexistent()"));
        assertFalse(ok);
        assertEq(address(passport).balance, 0);
    }

    function test_SubmitScoreIsNotPayable() public {
        FarmProofPassport.Score memory s = _defaultScore(alice);
        bytes memory sig = _sign(s, signerPk);
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        (bool ok,) = address(passport).call{value: 1}(abi.encodeCall(FarmProofPassport.submitScore, (s, sig)));
        assertFalse(ok);
        assertEq(address(passport).balance, 0);
    }
}
