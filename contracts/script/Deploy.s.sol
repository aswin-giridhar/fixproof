// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Fixproof} from "../src/Fixproof.sol";

/// @notice Deploys Fixproof on Aevum, registers the verifier for both checks and funds the agent
///         operator (tUSD8 for the bond budget + gas) and the session key (gas only).
/// Env: TOKEN, VERIFIER, OPERATOR, AGENT_SESSION, OPERATOR_TUSD8 (6 decimals), FEE_BPS
contract Deploy is Script {
    function run() external {
        IERC20 token = IERC20(vm.envAddress("TOKEN"));
        address verifier = vm.envAddress("VERIFIER");
        address operator = vm.envAddress("OPERATOR");
        address session = vm.envAddress("AGENT_SESSION");
        uint256 operatorUsd = vm.envUint("OPERATOR_TUSD8");
        uint256 feeBps = vm.envUint("FEE_BPS");

        vm.startBroadcast();
        Fixproof fp = new Fixproof(token, msg.sender, feeBps);
        fp.setVerifier(keccak256("a11y-axe-v1"), verifier, true);
        fp.setVerifier(keccak256("deps-audit-v1"), verifier, true);
        token.transfer(operator, operatorUsd);
        payable(operator).transfer(0.1 ether);
        payable(session).transfer(0.1 ether);
        vm.stopBroadcast();

        console2.log("Fixproof", address(fp));
    }
}
